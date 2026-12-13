import {
  normalizeCompareCandidateIds,
  normalizeCompareItemIds,
} from './compareSelection.js';
import {
  hydrateItemIfNeeded,
  itemNeedsHydration,
  mergeHydratedItemPayload,
} from './itemHydration.js';
import { persistHistoryStreamEnabled } from './historyStreamVisibility.js';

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
  if (state.historyStreamEnabled === false) {
    persistHistoryStreamEnabled(true);
  }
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

export const createPanelActions = (set, get) => {
  let previewHydrateSeq = 0;

  return {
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
            // Preserve the outer desktop return mode when diving from Compare -> Preview
            previewReturnViewMode: keepCompareContext
              ? state.previewReturnViewMode
              : (explicitReturnViewMode || inferPreviewReturnViewMode(state)),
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
          const reqSeq = ++previewHydrateSeq;
          const startLockEpoch = get().lockEpoch;
          hydrateItemIfNeeded(item)
            .then((fullItem) => {
              if (!fullItem?.id || fullItem.id !== targetId || fullItem === item) return;
              if (reqSeq !== previewHydrateSeq || get().lockEpoch !== startLockEpoch) return;
              set((state) => {
                if (state.panelMode !== 'preview' || state.previewItem?.id !== targetId) return {};
                const merged = mergeHydratedItemPayload(state.previewItem, fullItem);
                return merged === state.previewItem ? {} : { previewItem: merged };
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
          set((state) => buildIdlePanelUpdates(state));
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
            : (Array.isArray(state.compareSourceItems)
              ? state.compareSourceItems.filter((cand) => cand?.id && candidateSet.has(cand.id))
              : []);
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
            editingNoteId: null,
            editNote: '',
            addingTagItemId: null,
            newTagInput: '',
          };
        });
      } else {
        set((state) => buildIdlePanelUpdates(state));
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
  };
};
