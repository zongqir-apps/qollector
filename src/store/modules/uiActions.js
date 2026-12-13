import { normalizeCopyFeedbackSource } from './copyFeedback.js';
import { buildItemDerivations } from './itemsIndex.js';
import { applyItemPatchToState } from './itemPatchHelper.js';
import { clearCodeDetectionCache } from '../../services/codeDetectionService.js';
import {
  COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
  HISTORY_RECENT_SEARCHES_STORAGE_KEY,
  TOUR_COMPLETED_STORAGE_KEY,
} from '../../constants/storageKeys.js';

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
  'historyTagShortcutEnabled',
  'textChunkSplitterEnabled',
]);

export const createUiActions = (set, get = null) => ({
  setShowSettings: (v, tab = null) => set({ showSettings: v, settingsInitialTab: v ? tab : null }),
  setQuickInputOpen: (v) => set({ isQuickInputOpen: Boolean(v) }),
  openQuickInput: () => set({ isQuickInputOpen: true }),
  closeQuickInput: () => set({ isQuickInputOpen: false }),
  toggleQuickInput: () => set((state) => ({ isQuickInputOpen: !state.isQuickInputOpen })),
  setIsAlwaysOnTop: (v) => set({ isAlwaysOnTop: v }),
  toggleOrderLocked: () => set((state) => ({ isOrderLocked: !state.isOrderLocked })),
  setIsOrderLocked: (v) => set({ isOrderLocked: Boolean(v) }),
  setIsMiniMode: (v) => set({ isMiniMode: v }),
  setRightPanelBeforeMini: (v) => set({ rightPanelBeforeMini: v }),
  setIsLocked: (v) => set((state) => ({
    isLocked: Boolean(v),
    lockEpoch: (state.lockEpoch || 0) + 1,
  })),
  setHasPassword: (v) => {
    const enabled = Boolean(v);
    if (enabled && typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(HISTORY_RECENT_SEARCHES_STORAGE_KEY);
        localStorage.removeItem(COLLECTION_RECENT_SEARCHES_STORAGE_KEY);
      } catch {
        // Ignore storage failures.
      }
    }
    set(enabled ? {
      hasPassword: true,
      historyRecentSearches: [],
      collectionRecentSearches: [],
    } : { hasPassword: false });
  },
  lockAppState: () => {
    clearCodeDetectionCache();
    if (typeof get === 'function') {
      get()?.closeShareModal?.();
    }
    set((state) => ({
      showSettings: false,
      settingsInitialTab: null,
      isQuickInputOpen: false,
      showEditModal: false,
      editingItem: null,
      editModalInitialFocus: null,
      tourActive: false,
      isLocked: true,
      hasPassword: true,
      lockStatusLoaded: true,
      lockEpoch: (state.lockEpoch || 0) + 1,
      items: [],
      ...buildItemDerivations([]),
      hasMore: false,
      loading: false,
      loadingMore: false,
      deletedItemIds: [],
      focusedIndex: -1,
      selectedItemIds: [],
      panelMode: 'idle',
      previewItem: null,
      previewReturnMode: 'preview',
      previewReturnViewMode: 'left',
      compareCandidateIds: [],
      compareItemIds: [],
      compareSourceItems: [],
      searchQuery: '',
      debouncedSearchQuery: '',
      collectionSearchQuery: '',
      historyRecentSearches: [],
      collectionRecentSearches: [],
      selectedTags: [],
      collectionSelectedTags: [],
      showTagFilter: false,
      tagSearchQuery: '',
      editingNoteId: null,
      editNote: '',
      addingTagItemId: null,
      newTagInput: '',
      shareModalItem: null,
      shareResult: null,
      shareLoading: false,
      shareError: null,
      sharePendingConfirm: false,
      sharePendingData: null,
      shareConfig: null,
      emailRelayConfig: null,
      emailRelayEnabled: false,
      copiedItemId: null,
      copyFeedbackSource: null,
      itemsRevision: (state.itemsRevision || 0) + 1,
    }));
  },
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
    set((state) => applyItemPatchToState(state, updatedItem.id, updatedItem));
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
