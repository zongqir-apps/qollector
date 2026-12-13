import {
  hydrateItemIfNeeded,
  itemNeedsHydration,
  mergeHydratedItemPayload,
} from './itemHydration.js';
import { mutateItemSerialized } from './itemMutationHelper.js';

export const createEditModalActions = (set, get) => {
  let editHydrateSeq = 0;

  return ({
    openEditModal: (item = null, options = {}) => {
      const initialFocus = options?.initialFocus === 'note' ? 'note' : 'content';
      editHydrateSeq += 1;
      const reqSeq = editHydrateSeq;
      const reqLockEpoch = get().lockEpoch;

      if (item?.id) {
        set({
          editingItem: item,
          editModalInitialFocus: initialFocus,
          showEditModal: true,
        });
        if (itemNeedsHydration(item)) {
          const editingId = item.id;
          hydrateItemIfNeeded(item)
            .then((fullItem) => {
              if (editHydrateSeq !== reqSeq || get().lockEpoch !== reqLockEpoch) return;
              if (!fullItem?.id || fullItem.id !== editingId) return;
              set((state) => {
                if (!state.showEditModal || state.editingItem?.id !== editingId) return {};
                return {
                  editingItem: mergeHydratedItemPayload(state.editingItem, fullItem),
                };
              });
            })
            .catch((error) => {
              console.warn('[ItemHydration] edit hydration failed:', error);
            });
        }
      } else {
        // Unified quick-capture entry: route new-note creation to QuickNoteOverlay.
        set({
          isQuickInputOpen: true,
          showEditModal: false,
          editingItem: null,
          editModalInitialFocus: null,
        });
      }
    },

    handleEditModalSave: async (data) => {
      const { editingItem } = get();
      if (!editingItem?.id) {
        throw new Error('No item selected for editing');
      }
      try {
        await mutateItemSerialized({
          itemId: editingItem.id,
          fallbackItem: editingItem,
          get,
          set,
          reorder: true,
          mutate: async (baseItem) => {
            let resolvedBase = baseItem;
            if (itemNeedsHydration(resolvedBase)) {
              const hydrated = await hydrateItemIfNeeded(resolvedBase);
              if (hydrated?.id === resolvedBase.id) {
                resolvedBase = hydrated;
              }
            }
            const canApplyContentEdit = data.contentEdited !== false && !resolvedBase.content_truncated;
            const nextContent = canApplyContentEdit && data.content != null
              ? data.content
              : resolvedBase.content;
            const contentUpdated = canApplyContentEdit && nextContent !== resolvedBase.content;
            const updatedAt = Math.floor(Date.now() / 1000);
            const normalizedNote = typeof data.note === 'string' ? data.note.trim() : '';
            const nextTags = JSON.stringify(Array.isArray(data.tags) ? data.tags : []);
            const nextTruncated = Boolean(resolvedBase.content_truncated) && !canApplyContentEdit;
            const updatedItem = {
              ...resolvedBase,
              content: nextContent,
              ...(contentUpdated ? { original_content: nextContent } : {}),
              content_updated: contentUpdated,
              content_truncated: nextTruncated,
              user_note: normalizedNote,
              tags: nextTags,
              updated_at: updatedAt,
            };
            return {
              changed: true,
              updatedItem,
              statePatch: {
                content: updatedItem.content,
                ...(contentUpdated ? { original_content: nextContent } : {}),
                content_updated: false,
                content_truncated: nextTruncated,
                user_note: normalizedNote,
                tags: nextTags,
                updated_at: updatedAt,
              },
            };
          },
          buildExtraState: (state, updatedItem) => (
            state.editingItem?.id === updatedItem.id
              ? {
                showEditModal: false,
                editingItem: null,
                editModalInitialFocus: null,
              }
              : {}
          ),
        });
      } catch (error) {
        console.error('保存失败:', error);
        throw error;
      }
    },

    handleEditModalCancel: () => {
      editHydrateSeq += 1;
      set({ showEditModal: false, editingItem: null, editModalInitialFocus: null });
    },
  });
};
