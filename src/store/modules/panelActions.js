import {
  normalizeCompareCandidateIds,
  normalizeCompareItemIds,
} from './compareSelection.js';
import {
  hydrateItemIfNeeded,
  itemNeedsHydration,
} from './itemHydration.js';

const inferPreviewReturnViewMode = (state) => {
  if (!state.rightPanelEnabled) return 'left';
  if (!state.historyStreamEnabled) return 'right';
  return 'all';
};

const buildIdlePanelUpdates = (state) => {
  const returnViewMode = state.previewReturnViewMode || inferPreviewReturnViewMode(state);
  const updates = {
    panelMode: 'idle',
    previewItem: null,
    previewReturnMode: 'preview',
    compareCandidateIds: [],
    compareItemIds: [],
    compareSourceItems: [],
    editingNoteId: null,
    editNote: '',
    addingTagItemId: null,
    newTagInput: '',
  };
  // Returning to idle always ensures the history stream is visible (never restore
  // historyStreamEnabled: false when there is no active panel content left to show).
  if (returnViewMode === 'left') {
    updates.rightPanelEnabled = false;
    updates.historyStreamEnabled = true;
  } else if (returnViewMode === 'right' || returnViewMode === 'all') {
    updates.rightPanelEnabled = true;
    updates.historyStreamEnabled = true;
  }
  return updates;
};

export const createPanelActions = (set, get) => ({
  setPanelMode: (mode, item = null, options = {}) => {
    if (mode === 'preview' && item) {
      const currentState = get();
      const explicitReturnViewMode = typeof options.returnViewMode === 'string'
        ? options.returnViewMode
        : null;
      const allowToggle = options.allowToggle !== false;
      if (currentState.panelMode === 'preview' && currentState.previewItem?.id === item.id) {
        if (allowToggle) {
          get().backFromPreview();
        }
        return;
      }
      set((state) => {
        const keepCompareContext = state.panelMode === 'compare' && state.compareItemIds.length >= 2;
        return {
          panelMode: 'preview',
          previewItem: item,
          previewReturnMode: keepCompareContext ? 'compare' : 'preview',
          previewReturnViewMode: explicitReturnViewMode || inferPreviewReturnViewMode(state),
          compareCandidateIds: keepCompareContext ? state.compareCandidateIds : [],
          compareItemIds: keepCompareContext ? state.compareItemIds : [],
          compareSourceItems: keepCompareContext ? state.compareSourceItems : [],
          editingNoteId: null,
          editNote: '',
          addingTagItemId: null,
          newTagInput: '',
        };
      });
      if (itemNeedsHydration(item)) {
        const targetId = item.id;
        hydrateItemIfNeeded(item)
          .then((fullItem) => {
            if (!fullItem?.id || fullItem.id !== targetId) return;
            set((state) => {
              if (state.panelMode !== 'preview' || state.previewItem?.id !== targetId) return {};
              // Merge only hydrated payload fields so concurrent local edits (note/tags/favorite/metadata)
              // are never overwritten by an older snapshot.
              return {
                previewItem: {
                  ...state.previewItem,
                  content: fullItem.content ?? state.previewItem.content,
                  original_content: fullItem.original_content ?? state.previewItem.original_content,
                  ocr_text: fullItem.ocr_text ?? state.previewItem.ocr_text,
                  content_truncated: Boolean(fullItem.content_truncated),
                  ocr_truncated: Boolean(fullItem.ocr_truncated),
                },
              };
            });
          })
          .catch((error) => {
            console.warn('[ItemHydration] preview hydration failed:', error);
          });
      }
    } else if (mode === 'compare') {
      const compareCandidateIds = normalizeCompareCandidateIds(item);
      const fallbackCompareItemIds = normalizeCompareItemIds(compareCandidateIds);
      const incomingSourceItems = Array.isArray(item)
        ? item.filter((cand) => cand && typeof cand === 'object' && cand.id)
        : [];
      if (fallbackCompareItemIds.length < 2) {
        set({
          panelMode: 'idle',
          previewItem: null,
          previewReturnMode: 'preview',
          previewReturnViewMode: 'left',
          compareCandidateIds: [],
          compareItemIds: [],
          compareSourceItems: [],
        });
        return;
      }
      set((state) => {
        const candidateSet = new Set(compareCandidateIds);
        const canKeepCurrentPair = (
          state.panelMode === 'compare'
          && state.compareItemIds.length >= 2
          && state.compareItemIds.every((id) => candidateSet.has(id))
        );
        const nextSourceItems = incomingSourceItems.length > 0
          ? incomingSourceItems
          : state.compareSourceItems;
        return {
          panelMode: 'compare',
          previewItem: null,
          previewReturnMode: 'preview',
          previewReturnViewMode: state.panelMode === 'compare'
            ? state.previewReturnViewMode
            : inferPreviewReturnViewMode(state),
          rightPanelEnabled: state.isMiniMode ? state.rightPanelEnabled : true,
          compareCandidateIds,
          compareItemIds: canKeepCurrentPair ? state.compareItemIds : fallbackCompareItemIds,
          compareSourceItems: nextSourceItems,
        };
      });
    } else {
      set({
        panelMode: 'idle',
        previewItem: null,
        previewReturnMode: 'preview',
        previewReturnViewMode: inferPreviewReturnViewMode(get()),
        compareCandidateIds: [],
        compareItemIds: [],
        compareSourceItems: [],
      });
    }
  },

  setCompareItemIds: (itemsOrIds) => {
    const compareItemIds = normalizeCompareItemIds(itemsOrIds);
    if (compareItemIds.length < 2) return;
    set((state) => {
      const fallbackCandidateIds = normalizeCompareCandidateIds(itemsOrIds);
      const candidateIds = state.compareCandidateIds.length >= 2
        ? state.compareCandidateIds
        : fallbackCandidateIds;
      const candidateSet = new Set(candidateIds);
      if (!compareItemIds.every((id) => candidateSet.has(id))) {
        return {};
      }
      return {
        compareCandidateIds: candidateIds,
        compareItemIds,
      };
    });
  },

  backFromPreview: () => {
    set((state) => {
      if (
        state.panelMode === 'preview'
        && state.previewReturnMode === 'compare'
        && state.compareItemIds.length >= 2
      ) {
        return {
          panelMode: 'compare',
          previewItem: null,
          previewReturnMode: 'preview',
          previewReturnViewMode: inferPreviewReturnViewMode(state),
          editingNoteId: null,
          editNote: '',
          addingTagItemId: null,
          newTagInput: '',
        };
      }
      return buildIdlePanelUpdates(state);
    });
  },

  closeRightPanel: () => {
    set((state) => buildIdlePanelUpdates(state));
  },
});
