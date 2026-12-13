import { mutateItemSerialized } from './itemMutationHelper.js';

export const createNoteActions = (set, get) => ({
  startEditNote: (item) => {
    if (!item?.id) return;
    set({ editingNoteId: item.id, editNote: item.user_note || '' });
  },

  saveNote: async (item) => {
    if (!item?.id) return;
    const rawNote = get().editNote;
    const trimmed = typeof rawNote === 'string' ? rawNote.trim() : '';
    try {
      await mutateItemSerialized({
        itemId: item.id,
        fallbackItem: item,
        get,
        set,
        reorder: true,
        mutate: (baseItem) => {
          const updatedAt = Math.floor(Date.now() / 1000);
          return {
            changed: true,
            updatedItem: {
              ...baseItem,
              user_note: trimmed,
              content_updated: false,
              updated_at: updatedAt,
            },
            statePatch: {
              user_note: trimmed,
              updated_at: updatedAt,
            },
          };
        },
        buildExtraState: (state, updatedItem) => (
          state.editingNoteId === updatedItem.id
            ? { editingNoteId: null, editNote: '' }
            : {}
        ),
      });
    } catch (error) {
      console.error('保存备注失败:', error);
      throw error;
    }
  },

  cancelNoteEdit: () => {
    set({ editingNoteId: null, editNote: '' });
  },

  updateItemNote: async (item, note) => {
    if (!item?.id) return;
    const trimmed = typeof note === 'string' ? note.trim() : '';
    try {
      await mutateItemSerialized({
        itemId: item.id,
        fallbackItem: item,
        get,
        set,
        reorder: true,
        mutate: (baseItem) => {
          const updatedAt = Math.floor(Date.now() / 1000);
          return {
            changed: true,
            updatedItem: {
              ...baseItem,
              user_note: trimmed,
              content_updated: false,
              updated_at: updatedAt,
            },
            statePatch: {
              user_note: trimmed,
              updated_at: updatedAt,
            },
          };
        },
      });
    } catch (error) {
      console.error('[noteActions] updateItemNote failed:', error);
      throw error;
    }
  },
});
