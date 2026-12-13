import { invoke } from '@tauri-apps/api/core';
import { getTags } from '../../utils/tagHelpers.js';
import { fetchItemByIdSafe } from './itemHydration.js';
import { buildItemDerivations } from './itemsIndex.js';

const syncItemTagsInState = (set, itemId, serializedTags, updatedAt) => {
  set((state) => {
    const nextItems = (state.items || []).map((candidate) => (
      candidate.id === itemId
        ? { ...candidate, tags: serializedTags, updated_at: updatedAt }
        : candidate
    ));
    const nextCompareSourceItems = Array.isArray(state.compareSourceItems)
      ? state.compareSourceItems.map((candidate) => (
        candidate?.id === itemId
          ? { ...candidate, tags: serializedTags, updated_at: updatedAt }
          : candidate
      ))
      : state.compareSourceItems;
    return {
      items: nextItems,
      ...buildItemDerivations(nextItems),
      compareSourceItems: nextCompareSourceItems,
      previewItem: state.previewItem?.id === itemId
        ? { ...state.previewItem, tags: serializedTags, updated_at: updatedAt }
        : state.previewItem,
      itemsRevision: (state.itemsRevision || 0) + 1,
    };
  });
};

export const createTagActions = (set, get) => ({
  startAddTag: (item) => {
    set({ addingTagItemId: item.id, newTagInput: '' });
  },

  cancelAddTag: () => {
    set({ addingTagItemId: null, newTagInput: '' });
  },

  addTagToItem: async (item, tagToAdd) => {
    try {
      const normalizedTag = typeof tagToAdd === 'string' ? tagToAdd.trim() : '';
      if (!normalizedTag) return;
      const latestInStore = get().itemsById?.get(item.id)
        || get().items?.find((i) => i.id === item.id)
        || item;
      const freshItem = await fetchItemByIdSafe(item.id);
      const latestItem = freshItem?.id === item.id ? freshItem : latestInStore;
      const existingTags = getTags(latestItem.tags);
      if (existingTags.includes(normalizedTag)) {
        get().cancelAddTag();
        return;
      }
      // If promoting an AI tag, clean up the AI: prefix version
      const aiPrefixed = `AI:${normalizedTag}`;
      const filteredExisting = existingTags.filter(t => t !== aiPrefixed);
      const newTags = [...filteredExisting, normalizedTag];
      const serializedTags = JSON.stringify(newTags);
      const updatedAt = Math.floor(Date.now() / 1000);
      const updatedItem = {
        ...latestItem,
        tags: serializedTags,
        content_updated: false,
        updated_at: updatedAt,
      };
      await invoke('update_item', { item: updatedItem });
      syncItemTagsInState(set, updatedItem.id, serializedTags, updatedAt);
      await get().loadItems();
      get().cancelAddTag();
    } catch (error) {
      console.error('添加标签失败:', error);
      throw error;
    }
  },

  removeTagFromItem: async (item, tagToRemove) => {
    try {
      const latestInStore = get().itemsById?.get(item.id)
        || get().items?.find((i) => i.id === item.id)
        || item;
      const freshItem = await fetchItemByIdSafe(item.id);
      const latestItem = freshItem?.id === item.id ? freshItem : latestInStore;
      const existingTags = getTags(latestItem.tags);
      const newTags = existingTags.filter(t => t !== tagToRemove);
      const serializedTags = JSON.stringify(newTags);
      const updatedAt = Math.floor(Date.now() / 1000);
      const updatedItem = {
        ...latestItem,
        tags: serializedTags,
        content_updated: false,
        updated_at: updatedAt,
      };
      await invoke('update_item', { item: updatedItem });
      syncItemTagsInState(set, updatedItem.id, serializedTags, updatedAt);
      await get().loadItems();
    } catch (error) {
      console.error('移除标签失败:', error);
      throw error;
    }
  },

  updateItemTags: async (item, newTags) => {
    try {
      const latestInStore = get().itemsById?.get(item.id)
        || get().items?.find((i) => i.id === item.id)
        || item;
      const freshItem = await fetchItemByIdSafe(item.id);
      const latestItem = freshItem?.id === item.id ? freshItem : latestInStore;
      const serializedTags = JSON.stringify(newTags);
      const updatedAt = Math.floor(Date.now() / 1000);
      const updatedItem = {
        ...latestItem,
        tags: serializedTags,
        content_updated: false,
        updated_at: updatedAt,
      };
      await invoke('update_item', { item: updatedItem });
      syncItemTagsInState(set, updatedItem.id, serializedTags, updatedAt);
      await get().loadItems();
    } catch (error) {
      console.error('更新标签失败:', error);
      throw error;
    }
  },
});
