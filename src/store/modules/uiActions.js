import { normalizeCopyFeedbackSource } from './copyFeedback';
import { buildItemDerivations } from './itemsIndex';
import { TOUR_COMPLETED_STORAGE_KEY } from '../../constants/storageKeys';

const GENERAL_SETTING_KEYS = new Set([
  'startupFavoritesViewEnabled',
  'autoCleanupEnabled',
  'cleanupMaxAgeDays',
  'cleanupMaxItems',
  'autoPasteOnDoubleClick',
  'copyOnSelectEnabled',
  'copyOnSelectDoubleClickEnabled',
  'copyOnSelectSmartReplaceEnabled',
  'copyOnSelectKeyFallbackEnabled',
  'copyQollectSourceItems',
  'filterNoiseDigitsEnabled',
  'ignoreSensitiveClipboardEnabled',
  'collapseDuplicateItemsEnabled',
  'textChunkSplitterEnabled',
]);

export const createUiActions = (set) => ({
  setShowSettings: (v, tab = null) => set({ showSettings: v, settingsInitialTab: v ? tab : null }),
  setIsAlwaysOnTop: (v) => set({ isAlwaysOnTop: v }),
  toggleOrderLocked: () => set((state) => ({ isOrderLocked: !state.isOrderLocked })),
  setIsOrderLocked: (v) => set({ isOrderLocked: Boolean(v) }),
  setIsMiniMode: (v) => set({ isMiniMode: v }),
  setWorkbenchPanelBeforeMini: (v) => set({ workbenchPanelBeforeMini: v }),
  setIsLocked: (v) => set({ isLocked: v }),
  setHasPassword: (v) => set({ hasPassword: Boolean(v) }),
  lockAppState: () => set({
    showSettings: false,
    isLocked: true,
    hasPassword: true,
    lockStatusLoaded: true,
  }),
  patchGeneralSettings: (patch) => {
    if (!patch || typeof patch !== 'object') return;
    const safePatch = {};
    Object.entries(patch).forEach(([key, value]) => {
      if (GENERAL_SETTING_KEYS.has(key)) {
        safePatch[key] = value;
      }
    });
    if (Object.keys(safePatch).length > 0) {
      set(safePatch);
    }
  },
  patchItemInStore: (updatedItem) => {
    if (!updatedItem?.id) return;
    set((state) => {
      const patchCandidate = (candidate) => (
        candidate?.id === updatedItem.id ? { ...candidate, ...updatedItem } : candidate
      );
      const nextItems = (state.items || []).map(patchCandidate);
      const nextCompareSourceItems = Array.isArray(state.compareSourceItems)
        ? state.compareSourceItems.map(patchCandidate)
        : state.compareSourceItems;
      return {
        items: nextItems,
        ...buildItemDerivations(nextItems),
        compareSourceItems: nextCompareSourceItems,
        previewItem: state.previewItem?.id === updatedItem.id
          ? { ...state.previewItem, ...updatedItem }
          : state.previewItem,
        itemsRevision: state.itemsRevision + 1,
      };
    });
  },
  patchPreviewItem: (updatedItem) => {
    if (!updatedItem?.id) return;
    set((state) => ({
      previewItem: state.previewItem?.id === updatedItem.id
        ? { ...state.previewItem, ...updatedItem }
        : state.previewItem,
    }));
  },
  setThemeMode: (v) => set({ themeMode: v }),
  setEditNote: (v) => set({ editNote: v }),
  setNewTagInput: (v) => set({ newTagInput: v }),
  startTour: () => set({ tourActive: true, tourStep: 0, showSettings: false }),
  nextTourStep: () => set((state) => ({ tourStep: state.tourStep + 1 })),
  prevTourStep: () => set((state) => ({ tourStep: Math.max(0, state.tourStep - 1) })),
  completeTour: () => {
    set({ tourActive: false, tourStep: 0 });
    localStorage.setItem(TOUR_COMPLETED_STORAGE_KEY, 'true');
  },
  setCopiedItemId: (v, source = 'global') => set((state) => ({
    copiedItemId: v,
    copyFeedbackSource: v ? normalizeCopyFeedbackSource(source) : null,
    copyFeedbackToken: state.copyFeedbackToken + 1,
    lastCopyWasAutoPaste: false,
  })),
  setDebouncedSearchQuery: (v) => set({ debouncedSearchQuery: v }),
  setEmailRelayConfig: (config) => set({
    emailRelayConfig: config,
    emailRelayEnabled: Boolean(config?.enabled),
  }),
});
