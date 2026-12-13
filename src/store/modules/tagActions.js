import { invoke } from '@tauri-apps/api/core';
import { getTags } from '../../utils/tagHelpers.js';
import { fetchItemByIdSafe } from './itemHydration.js';
import { applyItemPatchToState } from './itemPatchHelper.js';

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
      const filteredExisting = existingTags.filter((t) => t !== aiPrefixed);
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
      set((state) => applyItemPatchToState(state, updatedItem.id, {
        tags: serializedTags,
        updated_at: updatedAt,
      }, {
        reorder: true,
        extraState: state.addingTagItemId === updatedItem.id
          ? { addingTagItemId: null, newTagInput: '' }
          : {},
      }));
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
      const newTags = existingTags.filter((t) => t !== tagToRemove);
      const serializedTags = JSON.stringify(newTags);
      const updatedAt = Math.floor(Date.now() / 1000);
      const updatedItem = {
        ...latestItem,
        tags: serializedTags,
        content_updated: false,
        updated_at: updatedAt,
      };
      await invoke('update_item', { item: updatedItem });
      set((state) => applyItemPatchToState(state, updatedItem.id, {
        tags: serializedTags,
        updated_at: updatedAt,
      }, { reorder: true }));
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
      set((state) => applyItemPatchToState(state, updatedItem.id, {
        tags: serializedTags,
        updated_at: updatedAt,
      }, { reorder: true }));
    } catch (error) {
      console.error('更新标签失败:', error);
      throw error;
    }
  },
});
