import {
  hydrateItemIfNeeded,
  hydrateItemsIfNeeded,
  itemNeedsHydration,
  mergeHydratedItemPayload,
} from './itemHydration.js';
import { persistHistoryStreamEnabled } from './historyStreamVisibility.js';
import { isTextComparableItem } from '../../utils/textDiff.js';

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
  let compareHydrateSeq = 0;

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
        set((state) => ({
          panelMode: 'preview',
          previewItem: item,
          previewReturnViewMode: explicitReturnViewMode || inferPreviewReturnViewMode(state),
          editingNoteId: null,
          editNote: '',
          addingTagItemId: null,
          newTagInput: '',
        }));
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
      } else {
        set((state) => buildIdlePanelUpdates(state));
      }
    },

    backFromPreview: () => {
      set((state) => buildIdlePanelUpdates(state));
    },

    closeRightPanel: () => {
      set((state) => buildIdlePanelUpdates(state));
    },

    openCompareModal: (itemsInput) => {
      const candidates = Array.isArray(itemsInput)
        ? itemsInput.filter(isTextComparableItem)
        : [];
      if (candidates.length < 2 || candidates[0].id === candidates[1].id) {
        return false;
      }
      const pair = [candidates[0], candidates[1]];
      const reqSeq = ++compareHydrateSeq;
      const startLockEpoch = get().lockEpoch;

      set({ compareModalItems: pair });

      const targetsToHydrate = pair.filter((entry) => itemNeedsHydration(entry));
      if (targetsToHydrate.length > 0) {
        hydrateItemsIfNeeded(targetsToHydrate)
          .then((hydratedList) => {
            if (reqSeq !== compareHydrateSeq || get().lockEpoch !== startLockEpoch) return;
            if (!Array.isArray(hydratedList) || hydratedList.length === 0) return;
            const byId = new Map(hydratedList.filter((h) => h?.id).map((h) => [h.id, h]));
            set((state) => {
              if (!Array.isArray(state.compareModalItems) || state.compareModalItems.length !== 2) {
                return {};
              }
              let changed = false;
              const nextPair = state.compareModalItems.map((existing) => {
                const full = existing?.id ? byId.get(existing.id) : null;
                if (!full) return existing;
                const merged = mergeHydratedItemPayload(existing, full);
                if (merged !== existing) changed = true;
                return merged;
              });
              return changed ? { compareModalItems: nextPair } : {};
            });
          })
          .catch((error) => {
            console.warn('[ItemHydration] compare modal hydration failed:', error);
          });
      }
      return true;
    },

    closeCompareModal: () => {
      compareHydrateSeq += 1;
      set({ compareModalItems: null });
    },

    swapCompareModalItems: () => {
      set((state) => {
        if (!Array.isArray(state.compareModalItems) || state.compareModalItems.length !== 2) {
          return {};
        }
        return {
          compareModalItems: [state.compareModalItems[1], state.compareModalItems[0]],
        };
      });
    },
  };
};
