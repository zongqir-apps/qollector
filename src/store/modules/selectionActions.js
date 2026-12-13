import { invoke } from '@tauri-apps/api/core';
import { deleteItem as deleteItemSvc } from '../../services/clipboardService';
import { saveQuickNote } from '../../services/quickNoteService';
import { QUICK_INPUT_SOURCE } from '../../utils/sourceConstants';
import { getTags, hasReservedTagPrefix } from '../../utils/tagHelpers';
import { pushCopyFeedback } from './copyFeedback';
import { hydrateItemsIfNeeded } from './itemHydration.js';
import { applyItemDeletionToState } from './itemPatchHelper.js';
import { mutateItemSerialized } from './itemMutationHelper.js';

const sortItemsByChronologicalAscending = (items) => (
  [...items].sort((a, b) => {
    const timeA = Number(a.created_at || a.updated_at || 0);
    const timeB = Number(b.created_at || b.updated_at || 0);
    if (timeA !== timeB) return timeA - timeB;
    return String(a.id || '').localeCompare(String(b.id || ''));
  })
);

const resolveSelectedItems = (state, sourceItems = null) => {
  const { selectedItemIds, items, itemsById } = state;
  if (!Array.isArray(selectedItemIds) || selectedItemIds.length === 0) {
    return [];
  }
  const preferredItems = Array.isArray(sourceItems) && sourceItems.length > 0 ? sourceItems : items;
  const preferredById = new Map(preferredItems.map((item) => [item.id, item]));
  return selectedItemIds
    .map((id) => preferredById.get(id) || itemsById?.get(id))
    .filter(Boolean);
};

const buildMergedTextFromSelection = async (selectedItems) => {
  const chronologicalItems = sortItemsByChronologicalAscending(selectedItems);
  const hydratedItems = await hydrateItemsIfNeeded(chronologicalItems, { requireFullPayload: true });
  const merged = hydratedItems
    .map((item) => (item.type_ === 'image' ? (item.ocr_text || '') : (item.content || '')).trim())
    .filter(Boolean)
    .join('\n\n');
  return { merged, count: hydratedItems.length };
};

export const createSelectionActions = (set, get) => {
  let deletingSelectionInFlight = false;

  return ({
    setSelectedItemIds: (itemIds) => {
      if (!Array.isArray(itemIds)) {
        set({ selectedItemIds: [] });
        return;
      }
      const normalized = Array.from(new Set(itemIds.filter(Boolean)));
      set({ selectedItemIds: normalized });
    },

    toggleSelectItem: (itemId) => {
      if (!itemId) return;
      const { selectedItemIds } = get();
      if (selectedItemIds.includes(itemId)) {
        set({ selectedItemIds: selectedItemIds.filter((id) => id !== itemId) });
      } else {
        set({ selectedItemIds: [...selectedItemIds, itemId] });
      }
    },

    clearSelection: () => {
      if (get().selectedItemIds.length === 0) return;
      set({ selectedItemIds: [] });
    },

    addTagToSelectedItems: async (tagToAdd, sourceItems = null) => {
      const normalizedTag = typeof tagToAdd === 'string' ? tagToAdd.trim() : '';
      if (!normalizedTag) {
        return { ok: false, reason: 'empty-tag' };
      }

      if (hasReservedTagPrefix(normalizedTag)) {
        return { ok: false, reason: 'reserved-prefix' };
      }

      if (get().selectedItemIds.length === 0) {
        return { ok: false, reason: 'empty-selection' };
      }

      const selectedItems = resolveSelectedItems(get(), sourceItems);
      if (selectedItems.length === 0) {
        return { ok: false, reason: 'items-not-found' };
      }

      const aiPrefixed = `AI:${normalizedTag}`;
      const updates = [];
      let updatedCount = 0;
      let unchangedCount = 0;
      let failedCount = 0;
      let firstError = null;

      for (const item of selectedItems) {
        try {
          const result = await mutateItemSerialized({
            itemId: item.id,
            fallbackItem: item,
            get,
            set,
            reorder: true,
            mutate: (baseItem) => {
              const existingTags = getTags(baseItem.tags);
              if (existingTags.includes(normalizedTag)) {
                return { changed: false };
              }
              const nextTagList = [
                ...existingTags.filter((entry) => entry !== aiPrefixed),
                normalizedTag,
              ];
              const tags = JSON.stringify(nextTagList);
              const updatedAt = Math.floor(Date.now() / 1000);
              return {
                changed: true,
                tags,
                updated_at: updatedAt,
                updatedItem: {
                  ...baseItem,
                  tags,
                  content_updated: false,
                  updated_at: updatedAt,
                },
                statePatch: {
                  tags,
                  updated_at: updatedAt,
                },
              };
            },
          });

          if (result?.changed) {
            updatedCount += 1;
            updates.push({ id: item.id, tags: result.tags, updated_at: result.updated_at });
          } else {
            unchangedCount += 1;
          }
        } catch (error) {
          failedCount += 1;
          if (!firstError) firstError = error;
        }
      }

      return {
        ok: updatedCount > 0 || failedCount === 0,
        tag: normalizedTag,
        updatedCount,
        unchangedCount,
        failedCount,
        updates,
        error: firstError ? String(firstError) : null,
      };
    },

    deleteSelectedItems: async () => {
      if (deletingSelectionInFlight) return { deletedCount: 0, failedCount: 0 };
      const startLockEpoch = get().lockEpoch;
      if (get().isLocked && get().hasPassword) return { deletedCount: 0, failedCount: 0 };
      const selectedIdsSnapshot = [...get().selectedItemIds];
      if (selectedIdsSnapshot.length === 0) return { deletedCount: 0, failedCount: 0 };
      deletingSelectionInFlight = true;
      const deletedIds = [];
      let failedCount = 0;
      try {
        for (const id of selectedIdsSnapshot) {
          const latestState = get();
          if (latestState.lockEpoch !== startLockEpoch || (latestState.isLocked && latestState.hasPassword)) {
            break;
          }
          try {
            await deleteItemSvc(id);
            deletedIds.push(id);
          } catch (error) {
            failedCount += 1;
            console.error('batch delete failed for item:', id, error);
          }
        }
        const latestAfter = get();
        if (
          deletedIds.length > 0
          && latestAfter.lockEpoch === startLockEpoch
          && !(latestAfter.isLocked && latestAfter.hasPassword)
        ) {
          const activeShareId = latestAfter.shareModalItem?.id;
          if (activeShareId && deletedIds.includes(activeShareId)) {
            latestAfter.cancelShareRequests?.();
          }
          set((state) => applyItemDeletionToState(state, deletedIds));
        }
        return { deletedCount: deletedIds.length, failedCount };
      } finally {
        deletingSelectionInFlight = false;
      }
    },

    copySelectedItemsMerged: async (sourceItems = null) => {
      const startLockEpoch = get().lockEpoch;
      if (get().isLocked && get().hasPassword) return { ok: false, count: 0 };
      if (get().selectedItemIds.length === 0) return { ok: false, count: 0 };
      try {
        const selectedItems = resolveSelectedItems(get(), sourceItems);
        if (selectedItems.length === 0) return { ok: false, count: 0 };

        const { merged, count } = await buildMergedTextFromSelection(selectedItems);
        const latestBeforeCopy = get();
        if (
          !merged
          || latestBeforeCopy.lockEpoch !== startLockEpoch
          || (latestBeforeCopy.isLocked && latestBeforeCopy.hasPassword)
        ) {
          return { ok: false, count: 0 };
        }

        await invoke('copy_plain_text', { text: merged });
        const latestAfterCopy = get();
        if (latestAfterCopy.lockEpoch !== startLockEpoch || (latestAfterCopy.isLocked && latestAfterCopy.hasPassword)) {
          return { ok: false, count: 0 };
        }
        const feedbackChannel = latestAfterCopy.showFavoritesOnly ? 'collection' : 'history';
        pushCopyFeedback(set, {
          itemId: `merged-${count}`,
          source: feedbackChannel,
          autoPaste: false,
          clearAfterMs: 1200,
          extraState: {
            selectedItemIds: [],
          },
        });
        return { ok: true, count };
      } catch (error) {
        console.error('merge copy failed:', error);
        return { ok: false, count: 0 };
      }
    },

    mergeSelectedItemsToNote: async (sourceItems = null) => {
      const startLockEpoch = get().lockEpoch;
      if (get().isLocked && get().hasPassword) return { ok: false, count: 0 };
      if (get().selectedItemIds.length === 0) return { ok: false, count: 0 };
      try {
        const selectedItems = resolveSelectedItems(get(), sourceItems);
        if (selectedItems.length === 0) return { ok: false, count: 0 };

        const { merged, count } = await buildMergedTextFromSelection(selectedItems);
        const latestBeforeSave = get();
        if (
          !merged
          || latestBeforeSave.lockEpoch !== startLockEpoch
          || (latestBeforeSave.isLocked && latestBeforeSave.hasPassword)
        ) {
          return { ok: false, count: 0 };
        }

        await saveQuickNote(merged, QUICK_INPUT_SOURCE, {
          autoFavorite: true,
        });
        const latestAfterSave = get();
        if (latestAfterSave.lockEpoch === startLockEpoch && !(latestAfterSave.isLocked && latestAfterSave.hasPassword)) {
          set({ selectedItemIds: [] });
        }
        return { ok: true, count };
      } catch (error) {
        console.error('merge to note failed:', error);
        return { ok: false, count: 0 };
      }
    },
  });
};
