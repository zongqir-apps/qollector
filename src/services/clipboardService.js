import { invoke } from '@tauri-apps/api/core';

export const copyItemToClipboard = async (item, options = {}) => {
  return invoke('copy_item', {
    item,
    skipTouch: Boolean(options?.skipTouch),
  });
};

export const deleteItem = async (id) => {
  return invoke('delete_item', { id });
};

export const getRecentItems = async (limit = 100) => {
  return invoke('get_recent_items', { limit });
};

export const getRecentItemsLight = async (limit = 50) => {
  return invoke('get_recent_items_light', { limit });
};

export const getMoreItems = async (limit = 50, offset = 0) => {
  return invoke('get_more_items', { limit, offset });
};

export const getCollectionFavoriteItems = async () => {
  return invoke('get_collection_favorite_items');
};

export const reorderCollectionFavoriteItems = async (orderedIds = []) => {
  return invoke('reorder_collection_favorite_items', { orderedIds });
};

export const searchItems = async (query, limit = 200, filters = undefined) => {
  return invoke('search_items', { query, limit, filters });
};

const COMMAND_MISSING_RE = /^Command\s+\S+\s+not found|unknown command/i;

export const searchItemIds = async (query, limit = 1000, filters = undefined) => {
  try {
    return await invoke('search_item_ids', { query, limit, filters });
  } catch (err) {
    const message = typeof err === 'string' ? err : String(err?.message || '');
    if (COMMAND_MISSING_RE.test(message.trim())) {
      const fallback = await invoke('search_items', { query, limit, filters });
      return Array.isArray(fallback) ? fallback.map((item) => item?.id).filter(Boolean) : [];
    }
    throw err;
  }
};

export const getUserTags = async (query = '', limit = 80, options = {}) => {
  const normalizedQuery = typeof query === 'string' && query.trim() ? query.trim() : null;
  const onlyFavorite = options?.onlyFavorite === true;
  const onlyPinned = options?.onlyPinned === true;
  return invoke('get_user_tags', {
    query: normalizedQuery,
    limit,
    onlyFavorite,
    onlyPinned,
  });
};
