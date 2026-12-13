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
import { fetchItemByIdSafe, hydrateItemIfNeeded } from './itemHydration.js';
import { buildItemDerivations, parsePositiveOrder } from './itemsIndex.js';
import { mergeUniqueById } from './historyListRuntime.js';

const shouldSkipInternalSourceCopy = (item, allowInternalCopy, options = {}) => {
  if (options?.bypassInternalSourceProtection) return false;
  if (allowInternalCopy) return false;
  const sourceApp = getSourceApp(item?.metadata);
  return isQollectManagedSource(sourceApp);
};

const syncCopiedItemActivity = (state, itemId, updatedAt) => {
  if (state.isOrderLocked) {
    return state;
  }
  const targetItem = state.items.find((candidate) => candidate.id === itemId);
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
      ...state,
      itemsRevision: state.itemsRevision + 1,
    };
  }

  return {
    ...state,
    items: sortedItems,
    ...buildItemDerivations(sortedItems),
    previewItem: nextPreviewItem,
    itemsRevision: state.itemsRevision + 1,
  };
};

export const createItemActions = (set, get) => ({
  handleCopy: async (item, source = 'global', options = {}) => {
    try {
      const itemForCopy = await hydrateItemIfNeeded(item);
      if (shouldSkipInternalSourceCopy(itemForCopy, get().copyQollectSourceItems, options)) {
        return false;
      }
      const isOrderLocked = Boolean(get().isOrderLocked);
      await copyItemToClipboard(itemForCopy, { skipTouch: isOrderLocked });
      if (!isOrderLocked) {
        const updatedAt = Math.floor(Date.now() / 1000);
        set((state) => syncCopiedItemActivity(state, itemForCopy.id, updatedAt));
      }
      pushCopyFeedback(set, {
        itemId: itemForCopy.id,
        source,
        autoPaste: false,
        clearAfterMs: 1000,
      });
      return true;
    } catch (error) {
      console.error('复制失败:', error);
      return false;
    }
  },

  handleCopyAndAutoPaste: async (item, source = 'global', options = {}) => {
    try {
      const itemForCopy = await hydrateItemIfNeeded(item);
      if (shouldSkipInternalSourceCopy(itemForCopy, get().copyQollectSourceItems, options)) {
        return false;
      }
      const isOrderLocked = Boolean(get().isOrderLocked);
      await copyItemToClipboard(itemForCopy, { skipTouch: isOrderLocked });
      if (!isOrderLocked) {
        const updatedAt = Math.floor(Date.now() / 1000);
        set((state) => syncCopiedItemActivity(state, itemForCopy.id, updatedAt));
      }
      pushCopyFeedback(set, {
        itemId: itemForCopy.id,
        source,
        autoPaste: false,
        clearAfterMs: 1000,
      });

      if (!SUPPORTS_AUTO_PASTE_ON_DOUBLE_CLICK || !get().autoPasteOnDoubleClick) {
        return true;
      }


      try {
        const pasted = await invoke('try_paste_foreground');
        if (pasted) {
          pushCopyFeedback(set, {
            itemId: itemForCopy.id,
            source,
            autoPaste: true,
            clearAfterMs: 1500,
          });
        } else {
          console.info('[AutoPaste] Platform not implemented, copied only');
        }
      } catch (error) {
        console.warn('[AutoPaste] Paste simulation failed, copied only:', error);
      }
      return true;
    } catch (error) {
      console.error('copy/auto-paste failed:', error);
      return false;
    }
  },

  handleCopyPlainText: async (text, source = 'global') => {
    try {
      await invoke('copy_plain_text', { text });
      pushCopyFeedback(set, {
        itemId: 'plain-text',
        source,
        autoPaste: false,
        clearAfterMs: 1000,
      });
      return true;
    } catch (error) {
      console.error('复制纯文本失败:', error);
      return false;
    }
  },

  toggleFavorite: async (item) => {
    try {
      const serverFavorite = await invoke('toggle_favorite_item', { id: item.id });
      const newFavorite = typeof serverFavorite === 'boolean' ? serverFavorite : !item.is_favorite;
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
            return { ...candidate, is_favorite: newFavorite, favorite_order: newFavorite ? 1 : null };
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
            }
            : state.editingItem,
          itemsRevision: state.itemsRevision + 1,
        };
      });
      return newFavorite;
    } catch (error) {
      console.error('Failed to toggle favorite:', error);
      return item.is_favorite;
    }
  },

  generateAITags: async (item) => {
    const itemForAI = await hydrateItemIfNeeded(item);
    const targetText = itemForAI?.type_ === 'image' ? itemForAI?.ocr_text : itemForAI?.content;
    if (!targetText || !String(targetText).trim()) return;
    set({ generatingAI: itemForAI.id });
    try {
      await generateAITagsForItem({ ...itemForAI, content: targetText });
      await get().loadItems();
    } catch (error) {
      console.error('AI 标签生成失败:', error);
      throw error;
    } finally {
      set({ generatingAI: null });
    }
  },

  handleOCR: async (item) => {
    if (!item.image_paths) return '';
    set({ ocrProcessing: item.id });
    try {
      if (!item?.image_paths) return null;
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
      const currentPreview = get().previewItem;
      if (currentPreview?.id === item.id) {
        set({
          previewItem: {
            ...currentPreview,
            ocr_text: text,
            ocr_truncated: false,
          },
        });
      }
      await get().loadItems();
      return text;
    } catch (error) {
      console.error('OCR 识别失败:', error);
      throw error;
    } finally {
      set({ ocrProcessing: null });
    }
  },

  handleOpenItem: async (item) => {
    try {
      await invoke('open_item', { id: item.id });
    } catch (error) {
      console.error('打开失败:', error);
    }
  },

  handleRevealInFolder: async (item) => {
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
    if (!item || item.type_ !== 'image') return;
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
    if (!item?.id) return;
    const nextBackgroundId = normalizeCardBackgroundId(backgroundId);
    const currentBackgroundId = getCardBackgroundIdFromMetadata(item.metadata);
    if (nextBackgroundId === currentBackgroundId) return;

    const latestInStore = get().itemsById?.get(item.id)
      || get().items?.find((candidate) => candidate.id === item.id)
      || item;
    const freshItem = await fetchItemByIdSafe(item.id);
    const baseItem = freshItem?.id === item.id ? freshItem : latestInStore;

    const updatedAt = Math.floor(Date.now() / 1000);
    const nextMetadata = withCardBackgroundInMetadata(baseItem.metadata, nextBackgroundId);
    const updatedItem = {
      ...baseItem,
      metadata: nextMetadata,
      content_updated: false,
      updated_at: updatedAt,
    };

    try {
      await invoke('update_item', { item: updatedItem });
      set((state) => {
        const nextItems = state.items.map((it) => {
          if (it.id !== item.id) return it;
          return {
            ...it,
            metadata: nextMetadata,
            content_updated: false,
            updated_at: updatedAt,
          };
        });
        const nextPreviewItem = state.previewItem?.id === item.id
          ? {
            ...state.previewItem,
            metadata: nextMetadata,
            content_updated: false,
            updated_at: updatedAt,
          }
          : state.previewItem;
        return {
          items: nextItems,
          ...buildItemDerivations(nextItems),
          previewItem: nextPreviewItem,
          itemsRevision: state.itemsRevision + 1,
        };
      });
    } catch (error) {
      console.error('set card background failed:', error);
    }
  },

  deleteItem: async (item) => {
    try {
      await deleteItemSvc(item.id);
      set((state) => {
        const nextItems = state.items.filter((candidate) => candidate.id !== item.id);
        const deletedActivePreview = state.previewItem?.id === item.id;
        const nextCompareCandidates = (state.compareCandidateIds || []).filter((id) => id !== item.id);
        const nextCompareItems = (state.compareItemIds || []).filter((id) => id !== item.id);
        const nextCompareSourceItems = Array.isArray(state.compareSourceItems)
          ? state.compareSourceItems.filter((candidate) => candidate?.id !== item.id)
          : state.compareSourceItems;
        const compareCleared = state.panelMode === 'compare' && nextCompareItems.length < 2;
        return {
          items: nextItems,
          ...buildItemDerivations(nextItems),
          selectedItemIds: (state.selectedItemIds || []).filter((id) => id !== item.id),
          deletedItemIds: Array.from(new Set([...(state.deletedItemIds || []).slice(-199), item.id])),
          panelMode: (deletedActivePreview || compareCleared) ? 'idle' : state.panelMode,
          previewItem: deletedActivePreview ? null : state.previewItem,
          previewReturnMode: deletedActivePreview ? 'idle' : state.previewReturnMode,
          compareCandidateIds: nextCompareCandidates,
          compareItemIds: compareCleared ? [] : nextCompareItems,
          compareSourceItems: compareCleared ? [] : nextCompareSourceItems,
          itemsRevision: state.itemsRevision + 1,
        };
      });
    } catch (error) {
      console.error('删除失败:', error);
    }
  },

  updateItemContent: async (itemId, newContent) => {
    if (!itemId) return;
    const updatedAt = Math.floor(Date.now() / 1000);
    const fallbackInStore = get().itemsById?.get(itemId) || null;
    const fetched = await fetchItemByIdSafe(itemId);
    const existing = fetched?.id === itemId ? fetched : fallbackInStore;
    if (!existing) {
      const err = new Error(`Item not found: ${itemId}`);
      console.error('[itemActions] updateItemContent aborted: item not found', itemId);
      throw err;
    }
    const updatedItem = {
      ...existing,
      id: itemId,
      content: newContent,
      content_updated: true,
      content_truncated: false,
      updated_at: updatedAt,
    };
    try {
      await invoke('update_item', { item: updatedItem });
      set((state) => {
        const nextItems = state.items.map((candidate) =>
          candidate.id === itemId
            ? {
              ...candidate,
              content: newContent,
              content_updated: false,
              content_truncated: false,
              updated_at: updatedAt,
            }
            : candidate
        );
        const nextPreviewItem = state.previewItem?.id === itemId
          ? {
            ...state.previewItem,
            content: newContent,
            content_updated: false,
            content_truncated: false,
            updated_at: updatedAt,
          }
          : state.previewItem;
        return {
          items: nextItems,
          ...buildItemDerivations(nextItems),
          previewItem: nextPreviewItem,
          itemsRevision: state.itemsRevision + 1,
        };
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
