import { getTags, hasReservedTagPrefix } from '../../utils/tagHelpers.js';
import { mutateItemSerialized } from './itemMutationHelper.js';

export const createTagActions = (set, get) => ({
  startAddTag: (item) => {
    if (!item?.id) return;
    set({ addingTagItemId: item.id, newTagInput: '' });
  },

  cancelAddTag: () => {
    set({ addingTagItemId: null, newTagInput: '' });
  },

  addTagToItem: async (item, tagToAdd) => {
    if (!item?.id) return;
    const normalizedTag = typeof tagToAdd === 'string' ? tagToAdd.trim() : '';
    if (!normalizedTag || hasReservedTagPrefix(normalizedTag)) return;

    try {
      await mutateItemSerialized({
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
          // If promoting an AI tag, clean up the AI: prefix version
          const aiPrefixed = `AI:${normalizedTag}`;
          const filteredExisting = existingTags.filter((t) => t !== aiPrefixed);
          const newTags = [...filteredExisting, normalizedTag];
          const serializedTags = JSON.stringify(newTags);
          const updatedAt = Math.floor(Date.now() / 1000);
          return {
            changed: true,
            updatedItem: {
              ...baseItem,
              tags: serializedTags,
              content_updated: false,
              updated_at: updatedAt,
            },
            statePatch: {
              tags: serializedTags,
              updated_at: updatedAt,
            },
          };
        },
        buildExtraState: (state, targetItem) => (
          state.addingTagItemId === targetItem.id
            ? { addingTagItemId: null, newTagInput: '' }
            : {}
        ),
      });
    } catch (error) {
      console.error('添加标签失败:', error);
      throw error;
    }
  },

  removeTagFromItem: async (item, tagToRemove) => {
    if (!item?.id) return;
    try {
      await mutateItemSerialized({
        itemId: item.id,
        fallbackItem: item,
        get,
        set,
        reorder: true,
        mutate: (baseItem) => {
          const existingTags = getTags(baseItem.tags);
          const newTags = existingTags.filter((t) => t !== tagToRemove);
          if (newTags.length === existingTags.length) {
            return { changed: false };
          }
          const serializedTags = JSON.stringify(newTags);
          const updatedAt = Math.floor(Date.now() / 1000);
          return {
            changed: true,
            updatedItem: {
              ...baseItem,
              tags: serializedTags,
              content_updated: false,
              updated_at: updatedAt,
            },
            statePatch: {
              tags: serializedTags,
              updated_at: updatedAt,
            },
          };
        },
      });
    } catch (error) {
      console.error('移除标签失败:', error);
      throw error;
    }
  },

  updateItemTags: async (item, newTags) => {
    if (!item?.id || !Array.isArray(newTags)) return;
    try {
      await mutateItemSerialized({
        itemId: item.id,
        fallbackItem: item,
        get,
        set,
        reorder: true,
        mutate: (baseItem) => {
          const sanitizedTags = [];
          const seen = new Set();
          newTags.forEach((raw) => {
            if (typeof raw !== 'string') return;
            const trimmed = raw.trim();
            if (!trimmed || seen.has(trimmed)) return;
            seen.add(trimmed);
            sanitizedTags.push(trimmed);
          });
          const serializedTags = JSON.stringify(sanitizedTags);
          const updatedAt = Math.floor(Date.now() / 1000);
          return {
            changed: true,
            updatedItem: {
              ...baseItem,
              tags: serializedTags,
              content_updated: false,
              updated_at: updatedAt,
            },
            statePatch: {
              tags: serializedTags,
              updated_at: updatedAt,
            },
          };
        },
      });
    } catch (error) {
      console.error('更新标签失败:', error);
      throw error;
    }
  },
});
