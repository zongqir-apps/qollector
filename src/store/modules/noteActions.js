import { invoke } from '@tauri-apps/api/core';
import { fetchItemByIdSafe } from './itemHydration.js';
import { buildItemDerivations } from './itemsIndex.js';

export const createNoteActions = (set, get) => ({
  startEditNote: (item) => {
    set({ editingNoteId: item.id, editNote: item.user_note || '' });
  },

  saveNote: async (item) => {
    try {
      const { editNote, loadItems } = get();
      const latestInStore = get().itemsById?.get(item.id)
        || get().items?.find((i) => i.id === item.id)
        || item;
      const freshItem = await fetchItemByIdSafe(item.id);
      const latestItem = freshItem?.id === item.id ? freshItem : latestInStore;
      const updatedAt = Math.floor(Date.now() / 1000);
      const updatedItem = {
        ...latestItem,
        user_note: editNote,
        content_updated: false,
        updated_at: updatedAt,
      };
      await invoke('update_item', { item: updatedItem });
      set((state) => {
        const nextItems = (state.items || []).map((candidate) => (
          candidate.id === updatedItem.id
            ? { ...candidate, user_note: editNote, updated_at: updatedAt }
            : candidate
        ));
        const nextCompareSourceItems = Array.isArray(state.compareSourceItems)
          ? state.compareSourceItems.map((candidate) => (
            candidate?.id === updatedItem.id
              ? { ...candidate, user_note: editNote, updated_at: updatedAt }
              : candidate
          ))
          : state.compareSourceItems;
        return {
          items: nextItems,
          ...buildItemDerivations(nextItems),
          compareSourceItems: nextCompareSourceItems,
          itemsRevision: (state.itemsRevision || 0) + 1,
          editingNoteId: null,
          editNote: '',
          previewItem: state.previewItem?.id === updatedItem.id
            ? { ...state.previewItem, user_note: editNote, updated_at: updatedAt }
            : state.previewItem,
        };
      });
      await loadItems();
    } catch (error) {
      console.error('保存备注失败:', error);
    }
  },

  cancelNoteEdit: () => {
    set({ editingNoteId: null, editNote: '' });
  },

  updateItemNote: async (item, note) => {
    try {
      const latestInStore = get().itemsById?.get(item.id)
        || get().items?.find((i) => i.id === item.id)
        || item;
      const freshItem = await fetchItemByIdSafe(item.id);
      const latestItem = freshItem?.id === item.id ? freshItem : latestInStore;
      const trimmed = typeof note === 'string' ? note.trim() : '';
      const updatedAt = Math.floor(Date.now() / 1000);
      const updatedItem = {
        ...latestItem,
        user_note: trimmed,
        content_updated: false,
        updated_at: updatedAt,
      };
      await invoke('update_item', { item: updatedItem });
      set((state) => {
        const nextItems = (state.items || []).map((candidate) => (
          candidate.id === updatedItem.id
            ? { ...candidate, user_note: updatedItem.user_note, updated_at: updatedAt }
            : candidate
        ));
        const nextCompareSourceItems = Array.isArray(state.compareSourceItems)
          ? state.compareSourceItems.map((candidate) => (
            candidate?.id === updatedItem.id
              ? { ...candidate, user_note: updatedItem.user_note, updated_at: updatedAt }
              : candidate
          ))
          : state.compareSourceItems;
        return {
          items: nextItems,
          ...buildItemDerivations(nextItems),
          compareSourceItems: nextCompareSourceItems,
          itemsRevision: (state.itemsRevision || 0) + 1,
          previewItem: state.previewItem?.id === updatedItem.id
            ? { ...state.previewItem, user_note: updatedItem.user_note, updated_at: updatedAt }
            : state.previewItem,
        };
      });
      await get().loadItems?.();
    } catch (error) {
      console.error('[noteActions] updateItemNote failed:', error);
      throw error;
    }
  },
});

