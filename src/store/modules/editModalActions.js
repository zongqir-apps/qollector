import { invoke } from '@tauri-apps/api/core';
import { QUICK_INPUT_SOURCE } from '../../utils/sourceConstants.js';
import { fetchItemByIdSafe, hydrateItemIfNeeded, itemNeedsHydration } from './itemHydration.js';
import { applyItemPatchToState } from './itemPatchHelper.js';

export const createEditModalActions = (set, get) => ({
  openEditModal: (item = null, options = {}) => {
    const initialFocus = options?.initialFocus === 'note' ? 'note' : 'content';
    if (item) {
      set({
        editModalMode: 'edit',
        editingItem: item,
        editModalInitialFocus: initialFocus,
        showEditModal: true,
      });
      if (itemNeedsHydration(item)) {
        const editingId = item.id;
        hydrateItemIfNeeded(item)
          .then((fullItem) => {
            if (!fullItem?.id || fullItem.id !== editingId) return;
            set((state) => {
              if (!state.showEditModal || state.editModalMode !== 'edit' || state.editingItem?.id !== editingId) return {};
              // Merge only hydrated payload fields so concurrent edits to note/tags/flags are preserved.
              return {
                editingItem: {
                  ...state.editingItem,
                  content: fullItem.content ?? state.editingItem.content,
                  original_content: fullItem.original_content ?? state.editingItem.original_content,
                  ocr_text: fullItem.ocr_text ?? state.editingItem.ocr_text,
                  content_truncated: Boolean(fullItem.content_truncated),
                  ocr_truncated: Boolean(fullItem.ocr_truncated),
                },
              };
            });
          })
          .catch((error) => {
            console.warn('[ItemHydration] edit hydration failed:', error);
          });
      }
    } else {
      // Unified quick-capture entry: route new-note creation to QuickNoteOverlay
      // instead of maintaining a duplicate floating sticky-note implementation in EditModal.
      set({
        isQuickInputOpen: true,
        showEditModal: false,
        editingItem: null,
        editModalInitialFocus: null,
      });
    }
  },

  handleEditModalSave: async (data) => {
    const { editModalMode, editingItem, loadItems } = get();
    try {
      if (editModalMode === 'new') {
        const itemId = await invoke('add_clipboard_item_manual', {
          content: data.content,
          contentType: 'text',
          source: QUICK_INPUT_SOURCE,
          autoFavorite: false,
        });
        if (data.tags.length > 0 || data.note) {
          const newItem = await invoke('get_item_by_id', { id: itemId });
          if (newItem) {
            const updatedItem = {
              ...newItem,
              user_note: data.note,
              tags: JSON.stringify(data.tags),
              content_updated: false,
              updated_at: Math.floor(Date.now() / 1000),
            };
            await invoke('update_item', { item: updatedItem });
          }
        }
      } else {
        let baseItem = editingItem;
        if (!baseItem?.id) {
          throw new Error('No item selected for editing');
        }
        // Always fetch the latest item from DB before saving (even when not truncated)
        // so editing note/tags/content never overwrites concurrent background AI/metadata updates.
        const freshItem = await fetchItemByIdSafe(baseItem.id);
        if (freshItem?.id === baseItem.id) {
          baseItem = freshItem;
        } else if (itemNeedsHydration(baseItem)) {
          const hydrated = await hydrateItemIfNeeded(baseItem);
          if (hydrated?.id === baseItem.id) {
            baseItem = hydrated;
          }
        }
        const canApplyContentEdit = data.contentEdited !== false && !baseItem.content_truncated;
        const nextContent = canApplyContentEdit && data.content != null
          ? data.content
          : baseItem.content;
        const contentUpdated = canApplyContentEdit && nextContent !== baseItem.content;
        const updatedAt = Math.floor(Date.now() / 1000);
        const updatedItem = {
          ...baseItem,
          content: nextContent,
          content_updated: contentUpdated,
          content_truncated: baseItem.content_truncated && !canApplyContentEdit,
          user_note: data.note,
          tags: JSON.stringify(data.tags),
          updated_at: updatedAt,
        };
        await invoke('update_item', { item: updatedItem });
        set((state) => applyItemPatchToState(state, updatedItem.id, {
          content: updatedItem.content,
          content_updated: false,
          content_truncated: updatedItem.content_truncated,
          user_note: updatedItem.user_note,
          tags: updatedItem.tags,
          updated_at: updatedAt,
        }, {
          reorder: true,
          extraState: state.editingItem?.id === updatedItem.id ? {
            showEditModal: false,
            editingItem: null,
            editModalInitialFocus: null,
          } : {},
        }));
        return;
      }
      await loadItems();
      set({ showEditModal: false, editingItem: null, editModalInitialFocus: null });
    } catch (error) {
      console.error('保存失败:', error);
      throw error;
    }
  },

  handleEditModalCancel: () => {
    set({ showEditModal: false, editingItem: null, editModalInitialFocus: null });
  },
});
