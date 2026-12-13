import { invoke } from '@tauri-apps/api/core';
import { fetchItemByIdSafe } from './itemHydration.js';
import { applyItemPatchToState } from './itemPatchHelper.js';

export const createNoteActions = (set, get) => ({
  startEditNote: (item) => {
    set({ editingNoteId: item.id, editNote: item.user_note || '' });
  },

  saveNote: async (item) => {
    try {
      const { editNote } = get();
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
      set((state) => applyItemPatchToState(state, updatedItem.id, {
        user_note: editNote,
        updated_at: updatedAt,
      }, {
        reorder: true,
        extraState: state.editingNoteId === updatedItem.id
          ? { editingNoteId: null, editNote: '' }
          : {},
      }));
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
      set((state) => applyItemPatchToState(state, updatedItem.id, {
        user_note: updatedItem.user_note,
        updated_at: updatedAt,
      }, { reorder: true }));
    } catch (error) {
      console.error('[noteActions] updateItemNote failed:', error);
      throw error;
    }
  },
});
