import { invoke } from '@tauri-apps/api/core';
import { generateAITagsForItem } from '../../services/aiService.js';
import {
  copyItemToClipboard,
  deleteItem as deleteItemSvc,
} from '../../services/clipboardService.js';
import {
  getCardBackgroundIdFromMetadata,
  normalizeCardBackgroundId,
  withCardBackgroundInMetadata,
} from '../../utils/cardBackgrounds.js';
import { getSourceApp } from '../../utils/tagHelpers.js';
import { isQollectManagedSource } from '../../utils/sourceConstants.js';
import { SUPPORTS_AUTO_PASTE_ON_DOUBLE_CLICK } from './platformSupport.js';
import { pushCopyFeedback } from './copyFeedback.js';
import { hydrateItemIfNeeded } from './itemHydration.js';
import { buildItemDerivations, parsePositiveOrder } from './itemsIndex.js';
import { mergeUniqueById } from './historyListRuntime.js';
import { applyItemDeletionToState, applyItemPatchToState } from './itemPatchHelper.js';
import { enqueueItemMutation, mutateItemSerialized } from './itemMutationHelper.js';

const shouldSkipInternalSourceCopy = (item, allowInternalCopy, options = {}) => {
  if (options?.bypassInternalSourceProtection) return false;
  if (allowInternalCopy) return false;
  const sourceApp = getSourceApp(item?.metadata);
  return isQollectManagedSource(sourceApp);
};

const syncCopiedItemActivity = (state, itemId, updatedAt) => {
  if (state.isOrderLocked) {
    return {};
  }
  const targetItem = state.itemsById?.get(itemId)
    || state.items.find((candidate) => candidate.id === itemId);
  const isTargetFavorite = Boolean(targetItem?.is_favorite);
  const targetFavoriteOrder = parsePositiveOrder(targetItem?.favorite_order);

  let changed = false;
  const nextItems = state.items.map((candidate) => {
    if (candidate.id === itemId) {
      changed = true;
      return {
        ...candidate,
        updated_at: updatedAt,
        ...(isTargetFavorite ? { favorite_order: 1 } : {}),
      };
    }
    if (isTargetFavorite && candidate.is_favorite) {
      const order = parsePositiveOrder(candidate.favorite_order);
      if (Number.isFinite(targetFavoriteOrder) && targetFavoriteOrder > 1) {
        if (Number.isFinite(order) && order < targetFavoriteOrder) {
          changed = true;
          return {
            ...candidate,
            favorite_order: order + 1,
          };
        }
      } else if (!Number.isFinite(targetFavoriteOrder)) {
        changed = true;
        return {
          ...candidate,
          favorite_order: Number.isFinite(order) ? order + 1 : 2,
        };
      }
    }
    return candidate;
  });

  const sortedItems = changed ? mergeUniqueById([], nextItems) : nextItems;

  const nextPreviewItem = state.previewItem?.id === itemId
    ? {
      ...state.previewItem,
      updated_at: updatedAt,
      ...(isTargetFavorite ? { favorite_order: 1 } : {}),
    }
    : state.previewItem;

  if (!changed && nextPreviewItem === state.previewItem) {
    // Still bump itemsRevision when an older item outside the in-memory page was copied & touched
    // so backend-backed views (CollectionBoard / search results) refresh ordering.
    return {
      itemsRevision: (state.itemsRevision || 0) + 1,
    };
  }

  return {
    items: sortedItems,
    ...buildItemDerivations(sortedItems),
    previewItem: nextPreviewItem,
    itemsRevision: (state.itemsRevision || 0) + 1,
  };
};

const addTrackedItemId = (currentIds, id) => {
  const list = Array.isArray(currentIds) ? currentIds : [];
  if (list.includes(id)) return list;
  return [...list, id];
};

const removeTrackedItemId = (currentIds, id) => {
  const list = Array.isArray(currentIds) ? currentIds : [];
  return list.filter((entry) => entry !== id);
};

export const createItemActions = (set, get) => {
  let copyActionSeq = 0;

  const isSessionUnlocked = (startLockEpoch) => {
    const state = get();
    if (state?.isLocked && state?.hasPassword) return false;
    if (startLockEpoch !== undefined && state?.lockEpoch !== startLockEpoch) return false;
    return true;
  };

  const performItemCopy = async (item, source = 'global', options = {}) => {
    const autoPasteRequested = Boolean(options?.autoPaste);
    const startLockEpoch = get()?.lockEpoch;
    if (!isSessionUnlocked(startLockEpoch)) return false;
    const reqSeq = ++copyActionSeq;
    try {
      if (get().lastCopyFailureReason !== null) {
        set({ lastCopyFailureReason: null });
      }

      const itemForCopy = await hydrateItemIfNeeded(item, { requireFullPayload: true });
      // Drop stale copy if a newer copy superseded this hydration or the app was locked in the meantime.
      if (copyActionSeq !== reqSeq || !isSessionUnlocked(startLockEpoch)) {
        return false;
      }
      if (shouldSkipInternalSourceCopy(itemForCopy, get().copyQollectSourceItems, options)) {
        set({ lastCopyFailureReason: 'skipped-internal' });
        return false;
      }

      const isOrderLocked = Boolean(get().isOrderLocked);
      await copyItemToClipboard(itemForCopy, { skipTouch: isOrderLocked });
      if (!isSessionUnlocked(startLockEpoch)) {
        return false;
      }

      const updatedAt = Math.floor(Date.now() / 1000);
      const buildActivityPatch = isOrderLocked
        ? null
        : (state) => syncCopiedItemActivity(state, itemForCopy.id, updatedAt);

      const shouldAutoPaste = autoPasteRequested
        && SUPPORTS_AUTO_PASTE_ON_DOUBLE_CLICK
        && Boolean(get().autoPasteOnDoubleClick);

      if (!shouldAutoPaste) {
        if (copyActionSeq === reqSeq) {
          pushCopyFeedback(set, {
            itemId: itemForCopy.id,
            source,
            autoPaste: false,
            clearAfterMs: 1000,
            extraState: buildActivityPatch || {},
          });
        } else if (buildActivityPatch) {
          set((state) => buildActivityPatch(state));
        }
        return true;
      }

      if (buildActivityPatch) {
        set((state) => buildActivityPatch(state));
      }

      let pasted = false;
      try {
        pasted = Boolean(await invoke('try_paste_foreground'));
        if (!pasted) {
          console.info('[AutoPaste] Platform not implemented, copied only');
        }
      } catch (error) {
        console.warn('[AutoPaste] Paste simulation failed, copied only:', error);
      }

      if (copyActionSeq === reqSeq && isSessionUnlocked(startLockEpoch)) {
        pushCopyFeedback(set, {
          itemId: itemForCopy.id,
          source,
          autoPaste: pasted,
          clearAfterMs: pasted ? 1500 : 1000,
        });
      }
      return true;
    } catch (error) {
      console.error(autoPasteRequested ? 'copy/auto-paste failed:' : '复制失败:', error);
      if (isSessionUnlocked(startLockEpoch)) {
        set({ lastCopyFailureReason: 'error' });
      }
      return false;
    }
  };

  return ({
    handleCopy: (item, source = 'global', options = {}) =>
      performItemCopy(item, source, { ...options, autoPaste: false }),

    handleCopyAndAutoPaste: (item, source = 'global', options = {}) =>
      performItemCopy(item, source, { ...options, autoPaste: true }),

    handleCopyPlainText: async (text, source = 'global') => {
      const startLockEpoch = get()?.lockEpoch;
      if (!isSessionUnlocked(startLockEpoch)) return false;
      const reqSeq = ++copyActionSeq;
      try {
        await invoke('copy_plain_text', { text });
        if (copyActionSeq === reqSeq && isSessionUnlocked(startLockEpoch)) {
          pushCopyFeedback(set, {
            itemId: 'plain-text',
            source,
            autoPaste: false,
            clearAfterMs: 1000,
          });
        }
        return true;
      } catch (error) {
        console.error('复制纯文本失败:', error);
        if (isSessionUnlocked(startLockEpoch)) {
          set({ lastCopyFailureReason: 'error' });
        }
        return false;
      }
    },

    toggleFavorite: async (item) => {
      if (!item?.id) return Boolean(item?.is_favorite);
      const startLockEpoch = get()?.lockEpoch;
      if (!isSessionUnlocked(startLockEpoch)) return Boolean(item?.is_favorite);

      return enqueueItemMutation(item.id, async () => {
        const latestBefore = get().itemsById?.get(item.id) || item;
        if (!isSessionUnlocked(startLockEpoch)) {
          return Boolean(latestBefore?.is_favorite);
        }
        try {
          const serverFavorite = await invoke('toggle_favorite_item', { id: item.id });
          const newFavorite = typeof serverFavorite === 'boolean'
            ? serverFavorite
            : !latestBefore.is_favorite;
          if (!isSessionUnlocked(startLockEpoch)) {
            return newFavorite;
          }
          const updatedAt = Math.floor(Date.now() / 1000);
          set((state) => {
            const shiftFavoriteOrder = (candidate) => {
              if (!newFavorite || candidate?.id === item.id || !candidate?.is_favorite) {
                return candidate;
              }
              const currentOrder = parsePositiveOrder(candidate.favorite_order);
              const nextOrder = Number.isFinite(currentOrder)
                ? currentOrder + 1
                : 2;
              return { ...candidate, favorite_order: nextOrder };
            };

            const updateFavoriteCandidate = (candidate) => {
              if (!candidate) return candidate;
              if (candidate.id === item.id) {
                return {
                  ...candidate,
                  is_favorite: newFavorite,
                  favorite_order: newFavorite ? 1 : null,
                  updated_at: updatedAt,
                };
              }
              return shiftFavoriteOrder(candidate);
            };

            const nextItems = state.items.map(updateFavoriteCandidate);
            const nextPreviewItem = updateFavoriteCandidate(state.previewItem);
            const nextCompareSourceItems = Array.isArray(state.compareSourceItems)
              ? state.compareSourceItems.map(updateFavoriteCandidate)
              : state.compareSourceItems;

            return {
              items: nextItems,
              ...buildItemDerivations(nextItems),
              previewItem: nextPreviewItem,
              compareSourceItems: nextCompareSourceItems,
              editingItem: state.editingItem?.id === item.id
                ? {
                  ...state.editingItem,
                  is_favorite: newFavorite,
                  favorite_order: newFavorite ? 1 : null,
                  updated_at: updatedAt,
                }
                : state.editingItem,
              shareModalItem: state.shareModalItem?.id === item.id
                ? {
                  ...state.shareModalItem,
                  is_favorite: newFavorite,
                  favorite_order: newFavorite ? 1 : null,
                  updated_at: updatedAt,
                }
                : state.shareModalItem,
              itemsRevision: (state.itemsRevision || 0) + 1,
            };
          });
          return newFavorite;
        } catch (error) {
          console.error('Failed to toggle favorite:', error);
          return Boolean(get().itemsById?.get(item.id)?.is_favorite ?? latestBefore.is_favorite);
        }
      });
    },

    generateAITags: async (item) => {
      if (!item?.id) return;
      const startLockEpoch = get()?.lockEpoch;
      if (!isSessionUnlocked(startLockEpoch)) return;
      if ((get().generatingAiIds || []).includes(item.id)) return;

      // Reserve generatingAiIds BEFORE async hydration to prevent TOCTOU double-billing on rapid clicks.
      set((state) => {
        const nextIds = addTrackedItemId(state.generatingAiIds, item.id);
        return {
          generatingAiIds: nextIds,
          generatingAI: item.id,
        };
      });

      try {
        const itemForAI = await hydrateItemIfNeeded(item);
        if (!isSessionUnlocked(startLockEpoch)) return;
        const targetText = itemForAI?.type_ === 'image' ? itemForAI?.ocr_text : itemForAI?.content;
        if (!targetText || !String(targetText).trim()) return;

        const result = await generateAITagsForItem(
          { ...itemForAI, content: targetText },
          { isStillAllowed: () => isSessionUnlocked(startLockEpoch) },
        );
        if (!isSessionUnlocked(startLockEpoch)) return;
        const updatedItem = result?.updatedItem;
        if (updatedItem?.id === itemForAI.id) {
          set((state) => applyItemPatchToState(state, updatedItem.id, {
            tags: updatedItem.tags,
            code_language: updatedItem.code_language,
            metadata: updatedItem.metadata,
            updated_at: updatedItem.updated_at,
          }));
        }
      } catch (error) {
        console.error('AI 标签生成失败:', error);
        throw error;
      } finally {
        set((state) => {
          const nextIds = removeTrackedItemId(state.generatingAiIds, item.id);
          return {
            generatingAiIds: nextIds,
            generatingAI: nextIds[nextIds.length - 1] || null,
          };
        });
      }
    },

    handleOCR: async (item) => {
      if (!item?.id || !item?.image_paths) return '';
      const startLockEpoch = get()?.lockEpoch;
      if (!isSessionUnlocked(startLockEpoch)) return '';
      if ((get().ocrProcessingIds || []).includes(item.id)) return '';

      set((state) => {
        const nextIds = addTrackedItemId(state.ocrProcessingIds, item.id);
        return {
          ocrProcessingIds: nextIds,
          ocrProcessing: item.id,
        };
      });

      try {
        let imagePath = null;
        try {
          const paths = JSON.parse(item.image_paths);
          imagePath = paths?.original || paths?.raw || null;
        } catch {
          const plain = String(item.image_paths).trim();
          imagePath = plain || null;
        }
        if (!imagePath) return null;
        const text = await invoke('recognize_and_update', { itemId: item.id, imagePath });
        if (!isSessionUnlocked(startLockEpoch)) return text;
        set((state) => applyItemPatchToState(state, item.id, {
          ocr_text: text,
          ocr_truncated: false,
        }));
        return text;
      } catch (error) {
        console.error('OCR 识别失败:', error);
        throw error;
      } finally {
        set((state) => {
          const nextIds = removeTrackedItemId(state.ocrProcessingIds, item.id);
          return {
            ocrProcessingIds: nextIds,
            ocrProcessing: nextIds[nextIds.length - 1] || null,
          };
        });
      }
    },

    handleOpenItem: async (item) => {
      if (!item?.id) return;
      try {
        await invoke('open_item', { id: item.id });
      } catch (error) {
        console.error('打开失败:', error);
      }
    },

    handleRevealInFolder: async (item) => {
      if (!item?.id) return;
      try {
        await invoke('reveal_in_folder', { id: item.id });
      } catch (error) {
        console.error('reveal in folder failed:', error);
      }
    },

    handleOpenUrl: async (url) => {
      if (!url) return;
      try {
        await invoke('open_url', { url });
      } catch (error) {
        console.error('open url failed:', error);
      }
    },

    handleSaveImageAs: async (item) => {
      if (!item?.id || item.type_ !== 'image') return;
      try {
        await invoke('save_image_as', { id: item.id });
      } catch (error) {
        const message = typeof error === 'string' ? error : (error?.message || '');
        if (message !== 'CANCELLED') {
          console.error('save image as failed:', error);
        }
      }
    },

    setCardBackground: async (item, backgroundId) => {
      if (!item?.id) return false;
      const nextBackgroundId = normalizeCardBackgroundId(backgroundId);
      const latestInStore = get().itemsById?.get(item.id) || item;
      const currentBackgroundId = getCardBackgroundIdFromMetadata(latestInStore.metadata);
      if (nextBackgroundId === currentBackgroundId) return true;

      try {
        await mutateItemSerialized({
          itemId: item.id,
          fallbackItem: latestInStore,
          get,
          set,
          reorder: true,
          mutate: (baseItem) => {
            if (getCardBackgroundIdFromMetadata(baseItem.metadata) === nextBackgroundId) {
              return { changed: false };
            }
            const updatedAt = Math.floor(Date.now() / 1000);
            const nextMetadata = withCardBackgroundInMetadata(baseItem.metadata, nextBackgroundId);
            const updatedItem = {
              ...baseItem,
              metadata: nextMetadata,
              content_updated: false,
              updated_at: updatedAt,
            };
            return {
              changed: true,
              updatedItem,
              statePatch: {
                metadata: nextMetadata,
                content_updated: false,
                updated_at: updatedAt,
              },
            };
          },
        });
        return true;
      } catch (error) {
        console.error('set card background failed:', error);
        return false;
      }
    },

    deleteItem: async (item) => {
      if (!item?.id) return false;
      try {
        await deleteItemSvc(item.id);
        if (get().shareModalItem?.id === item.id) {
          get().cancelShareRequests?.();
        }
        set((state) => applyItemDeletionToState(state, item.id));
        return true;
      } catch (error) {
        console.error('删除失败:', error);
        return false;
      }
    },

    updateItemContent: async (itemId, newContent) => {
      if (!itemId) return;
      try {
        await mutateItemSerialized({
          itemId,
          get,
          set,
          reorder: true,
          mutate: (existing) => {
            const updatedAt = Math.floor(Date.now() / 1000);
            const updatedItem = {
              ...existing,
              id: itemId,
              content: newContent,
              original_content: newContent,
              content_updated: true,
              content_truncated: false,
              updated_at: updatedAt,
            };
            return {
              changed: true,
              updatedItem,
              statePatch: {
                content: newContent,
                original_content: newContent,
                content_updated: false,
                content_truncated: false,
                updated_at: updatedAt,
              },
            };
          },
        });
      } catch (error) {
        console.error('[itemActions] updateItemContent failed:', error);
        throw error;
      }
    },

    setFocusedIndex: (indexOrUpdater) =>
      set((state) => ({
        focusedIndex:
          typeof indexOrUpdater === 'function'
            ? indexOrUpdater(state.focusedIndex)
            : indexOrUpdater,
      })),
  });
};
