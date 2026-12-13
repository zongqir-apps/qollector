import { applyItemPatchToState } from './itemPatchHelper.js';
import { mergeHydratedItemPayload } from './itemHydration.js';
import { buildClearedClipboardState, scrubSensitiveLocalStorage } from './runtimeActions.js';
import { clearHistorySnapshot } from './historySnapshot.js';
import { clearShareCache } from './shareCache.js';
import { clearCopyFeedbackTimer } from './copyFeedback.js';
import { clearCodeDetectionCache } from '../../services/codeDetectionService.js';
import { safeSetStorageItem } from '../../utils/safeStorage.js';
import { TOUR_COMPLETED_STORAGE_KEY } from '../../constants/storageKeys.js';

const GENERAL_SETTING_KEYS = new Set([
  'autoCleanupEnabled',
  'cleanupMaxAgeDays',
  'cleanupMaxItems',
  'autoPasteOnDoubleClick',
  'copyQollectSourceItems',
  'historyTagShortcutEnabled',
  'textChunkSplitterEnabled',
]);

export const createUiActions = (set, get = null) => ({
  setShowSettings: (v, tab = null) => set((state) => {
    const nextShow = Boolean(v);
    const nextTab = nextShow ? tab : null;
    if (state.showSettings === nextShow && state.settingsInitialTab === nextTab) return {};
    return { showSettings: nextShow, settingsInitialTab: nextTab };
  }),
  openQuickInput: () => set((state) => (state.isQuickInputOpen ? {} : { isQuickInputOpen: true })),
  closeQuickInput: () => set((state) => (!state.isQuickInputOpen ? {} : { isQuickInputOpen: false })),
  toggleQuickInput: () => set((state) => ({ isQuickInputOpen: !state.isQuickInputOpen })),
  setIsAlwaysOnTop: (v) => set((state) => (state.isAlwaysOnTop === Boolean(v) ? {} : { isAlwaysOnTop: Boolean(v) })),
  toggleOrderLocked: () => set((state) => ({ isOrderLocked: !state.isOrderLocked })),
  setIsMiniMode: (v) => set((state) => (state.isMiniMode === Boolean(v) ? {} : { isMiniMode: Boolean(v) })),
  setRightPanelBeforeMini: (v) => set((state) => (state.rightPanelBeforeMini === v ? {} : { rightPanelBeforeMini: v })),
  setIsLocked: (v) => set((state) => ({
    isLocked: Boolean(v),
    lockEpoch: (state.lockEpoch || 0) + 1,
  })),
  setHasPassword: (v) => {
    const enabled = Boolean(v);
    if (enabled) {
      clearHistorySnapshot();
      scrubSensitiveLocalStorage({ includeLayoutPrefs: false, includeUserPrefs: false });
    }
    set(enabled ? {
      hasPassword: true,
      historyRecentSearches: [],
      collectionRecentSearches: [],
    } : { hasPassword: false });
  },
  lockAppState: () => {
    clearHistorySnapshot();
    clearCodeDetectionCache();
    clearShareCache();
    clearCopyFeedbackTimer();
    if (typeof get === 'function') {
      get()?.cancelShareRequests?.();
    }
    scrubSensitiveLocalStorage({ includeLayoutPrefs: false, includeUserPrefs: false });
    set((state) => ({
      ...buildClearedClipboardState(state),
      showSettings: false,
      settingsInitialTab: null,
      tourActive: false,
      isLocked: true,
      hasPassword: true,
      lockStatusLoaded: true,
      lockEpoch: (state.lockEpoch || 0) + 1,
      emailRelayConfig: null,
      emailRelayEnabled: false,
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
    set((state) => {
      if (state.previewItem?.id !== updatedItem.id) return {};
      const merged = mergeHydratedItemPayload(state.previewItem, updatedItem);
      return merged === state.previewItem ? {} : { previewItem: merged };
    });
  },
  setThemeMode: (v) => set((state) => (state.themeMode === v ? {} : { themeMode: v })),
  setEditNote: (v) => set((state) => (state.editNote === v ? {} : { editNote: v })),
  setNewTagInput: (v) => set((state) => (state.newTagInput === v ? {} : { newTagInput: v })),
  startTour: () => set({ tourActive: true, tourStep: 0, showSettings: false }),
  nextTourStep: () => set((state) => ({ tourStep: state.tourStep + 1 })),
  prevTourStep: () => set((state) => ({ tourStep: Math.max(0, state.tourStep - 1) })),
  completeTour: () => {
    set({ tourActive: false, tourStep: 0 });
    safeSetStorageItem(TOUR_COMPLETED_STORAGE_KEY, 'true');
  },
  setDebouncedSearchQuery: (v) => set((state) => (state.debouncedSearchQuery === v ? {} : { debouncedSearchQuery: v })),
  setEmailRelayConfig: (config) => set({
    emailRelayConfig: config
      ? {
        enabled: Boolean(config.enabled),
        from_address: config.from_address || '',
        smtp_host: config.smtp_host || '',
        smtp_port: config.smtp_port,
      }
      : null,
    emailRelayEnabled: Boolean(config?.enabled),
  }),
});
