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
import { applyItemDeletionToState, applyItemPatchToState } from './itemPatchHelper.js';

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

export const createItemActions = (set, get) => {
  const favoriteSeqByItem = new Map();
  const backgroundSeqByItem = new Map();

  return ({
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
    if (!item?.id) return item?.is_favorite;
    const reqSeq = (favoriteSeqByItem.get(item.id) || 0) + 1;
    favoriteSeqByItem.set(item.id, reqSeq);
    try {
      const serverFavorite = await invoke('toggle_favorite_item', { id: item.id });
      const newFavorite = typeof serverFavorite === 'boolean' ? serverFavorite : !item.is_favorite;
      if (favoriteSeqByItem.get(item.id) !== reqSeq) {
        return newFavorite;
      }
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
          shareModalItem: state.shareModalItem?.id === item.id
            ? {
              ...state.shareModalItem,
              is_favorite: newFavorite,
              favorite_order: newFavorite ? 1 : null,
            }
            : state.shareModalItem,
          itemsRevision: state.itemsRevision + 1,
        };
      });
      return newFavorite;
    } catch (error) {
      console.error('Failed to toggle favorite:', error);
      return item.is_favorite;
    } finally {
      if (favoriteSeqByItem.get(item.id) === reqSeq) {
        favoriteSeqByItem.delete(item.id);
      }
    }
  },

  generateAITags: async (item) => {
    const itemForAI = await hydrateItemIfNeeded(item);
    const targetText = itemForAI?.type_ === 'image' ? itemForAI?.ocr_text : itemForAI?.content;
    if (!targetText || !String(targetText).trim()) return;
    set({ generatingAI: itemForAI.id });
    try {
      await generateAITagsForItem({ ...itemForAI, content: targetText });
      const freshItem = await fetchItemByIdSafe(itemForAI.id);
      if (freshItem?.id === itemForAI.id) {
        set((state) => applyItemPatchToState(state, freshItem.id, {
          tags: freshItem.tags,
          metadata: freshItem.metadata,
          updated_at: freshItem.updated_at,
        }));
      }
      await get().loadItems();
    } catch (error) {
      console.error('AI 标签生成失败:', error);
      throw error;
    } finally {
      set((state) => (state.generatingAI === itemForAI.id ? { generatingAI: null } : {}));
    }
  },

  handleOCR: async (item) => {
    if (!item?.id || !item?.image_paths) return '';
    set({ ocrProcessing: item.id });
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
      set((state) => applyItemPatchToState(state, item.id, {
        ocr_text: text,
        ocr_truncated: false,
      }));
      await get().loadItems();
      return text;
    } catch (error) {
      console.error('OCR 识别失败:', error);
      throw error;
    } finally {
      set((state) => (state.ocrProcessing === item.id ? { ocrProcessing: null } : {}));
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
    if (!item?.id) return false;
    const nextBackgroundId = normalizeCardBackgroundId(backgroundId);
    const currentBackgroundId = getCardBackgroundIdFromMetadata(item.metadata);
    if (nextBackgroundId === currentBackgroundId) return true;

    const reqSeq = (backgroundSeqByItem.get(item.id) || 0) + 1;
    backgroundSeqByItem.set(item.id, reqSeq);

    const latestInStore = get().itemsById?.get(item.id)
      || get().items?.find((candidate) => candidate.id === item.id)
      || item;
    const freshItem = await fetchItemByIdSafe(item.id);
    if (backgroundSeqByItem.get(item.id) !== reqSeq) return false;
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
      if (backgroundSeqByItem.get(item.id) !== reqSeq) return false;
      set((state) => applyItemPatchToState(state, item.id, {
        metadata: nextMetadata,
        content_updated: false,
        updated_at: updatedAt,
      }));
      return true;
    } catch (error) {
      console.error('set card background failed:', error);
      return false;
    } finally {
      if (backgroundSeqByItem.get(item.id) === reqSeq) {
        backgroundSeqByItem.delete(item.id);
      }
    }
  },

  deleteItem: async (item) => {
    if (!item?.id) return false;
    try {
      await deleteItemSvc(item.id);
      if (get().shareModalItem?.id === item.id) {
        get().closeShareModal?.();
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
      set((state) => applyItemPatchToState(state, itemId, {
        content: newContent,
        content_updated: false,
        content_truncated: false,
        updated_at: updatedAt,
      }, { reorder: true }));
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
