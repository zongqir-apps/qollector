import { invoke } from '@tauri-apps/api/core';

export const itemNeedsHydration = (item) => (
  Boolean(item?.content_truncated || item?.ocr_truncated)
);

/**
 * Authoritative item fetch distinguishing missing/deleted row (`ok: true, item: null`)
 * from transport/IPC failure (`ok: false, item: null, error`).
 */
export const fetchItemByIdResult = async (id) => {
  if (!id) return { ok: false, item: null, error: new Error('Missing item id') };
  try {
    const item = await invoke('get_item_by_id', { id });
    return { ok: true, item: item?.id ? item : null, error: null };
  } catch (error) {
    console.warn('[ItemHydration] fetch failed:', error);
    return { ok: false, item: null, error };
  }
};

export const fetchItemByIdSafe = async (id) => {
  const result = await fetchItemByIdResult(id);
  return result.item;
};

/**
 * Safely merge hydrated content/OCR fields onto a live item without clobbering
 * concurrent edits (tags, note, favorite, metadata) or newer local content edits.
 */
export const mergeHydratedItemPayload = (baseItem, hydratedItem) => {
  if (!baseItem?.id || !hydratedItem || hydratedItem.id !== baseItem.id) {
    return baseItem;
  }

  const baseUpdatedAt = Number(baseItem.updated_at || 0);
  const hydratedUpdatedAt = Number(hydratedItem.updated_at || 0);
  if (hydratedUpdatedAt > 0 && baseUpdatedAt > 0 && hydratedUpdatedAt < baseUpdatedAt) {
    return baseItem;
  }

  const shouldMergeContent = Boolean(baseItem.content_truncated) && !hydratedItem.content_truncated && hydratedItem.content != null;
  const shouldMergeOcr = Boolean(baseItem.ocr_truncated) && !hydratedItem.ocr_truncated && hydratedItem.ocr_text != null;
  const nextOriginalContent = (typeof hydratedItem.original_content === 'string' && hydratedItem.original_content.length > 0)
    ? hydratedItem.original_content
    : baseItem.original_content;

  if (!shouldMergeContent && !shouldMergeOcr && nextOriginalContent === baseItem.original_content) {
    return baseItem;
  }

  return {
    ...baseItem,
    ...(shouldMergeContent ? { content: hydratedItem.content, content_truncated: false } : {}),
    ...(shouldMergeOcr ? { ocr_text: hydratedItem.ocr_text, ocr_truncated: false } : {}),
    original_content: nextOriginalContent,
  };
};

export const hydrateItemIfNeeded = async (item, options = {}) => {
  const requireFullPayload = options?.requireFullPayload === true;
  if (!item || !item.id || !itemNeedsHydration(item)) return item;
  const { ok, item: full, error } = await fetchItemByIdResult(item.id);
  const resolved = full || item;
  if (requireFullPayload && (!ok || !full || itemNeedsHydration(resolved))) {
    throw error || new Error(`Unable to hydrate full payload for item ${item.id}`);
  }
  return resolved;
};

export const hydrateItemsIfNeeded = async (items, options = {}) => {
  const requireFullPayload = options?.requireFullPayload === true;
  if (!Array.isArray(items) || items.length === 0) return [];
  const uniqueById = new Map();
  items.forEach((item) => {
    if (!item?.id || uniqueById.has(item.id)) return;
    uniqueById.set(item.id, item);
  });

  const hydratedById = new Map();
  await Promise.all(Array.from(uniqueById.values()).map(async (item) => {
    if (!itemNeedsHydration(item)) return;
    const { ok, item: full, error } = await fetchItemByIdResult(item.id);
    if (requireFullPayload && (!ok || !full || itemNeedsHydration(full))) {
      throw error || new Error(`Unable to hydrate full payload for item ${item.id}`);
    }
    if (full?.id) hydratedById.set(full.id, full);
  }));

  return items.map((item) => hydratedById.get(item.id) || item);
};
