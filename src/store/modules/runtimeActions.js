import { buildItemDerivations } from './itemsIndex.js';
import { clearCodeDetectionCache } from '../../services/codeDetectionService.js';
import {
  ACTIVE_WORKBENCH_ID_STORAGE_KEY,
  COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
  FILTER_VIEWS_STORAGE_KEY,
  HISTORY_RECENT_SEARCHES_STORAGE_KEY,
  HISTORY_STREAM_ENABLED_STORAGE_KEY,
  QUICK_NOTE_DRAFT_STORAGE_KEY,
  WORKBENCH_FILTER_VIEWS_STORAGE_KEY,
  WORKBENCH_RECENT_SEARCHES_STORAGE_KEY,
} from '../../constants/storageKeys.js';

const EXTRA_USER_STORAGE_KEYS = [
  'qollect_ai_custom_actions_v3',
  'qollect_ai_preset_overrides_v3',
];

const CLIPBOARD_STORAGE_KEYS = [
  QUICK_NOTE_DRAFT_STORAGE_KEY,
  HISTORY_RECENT_SEARCHES_STORAGE_KEY,
  COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
  WORKBENCH_RECENT_SEARCHES_STORAGE_KEY,
  FILTER_VIEWS_STORAGE_KEY,
  WORKBENCH_FILTER_VIEWS_STORAGE_KEY,
  ACTIVE_WORKBENCH_ID_STORAGE_KEY,
  HISTORY_STREAM_ENABLED_STORAGE_KEY,
];

const buildClearedClipboardState = (state) => ({
  items: [],
  ...buildItemDerivations([]),
  historyRecentSearches: [],
  collectionRecentSearches: [],
  searchQuery: '',
  debouncedSearchQuery: '',
  collectionSearchQuery: '',
  selectedType: 'all',
  selectedTags: [],
  collectionSelectedTags: [],
  showTagFilter: false,
  tagSearchQuery: '',
  showFavoritesOnly: false,
  focusedIndex: -1,
  loading: false,
  hasMore: false,
  loadingMore: false,
  historyLoadStopReason: null,
  historyStreamEnabled: true,
  itemsRevision: (state.itemsRevision || 0) + 1,
  deletedItemIds: [],
  panelMode: 'idle',
  previewItem: null,
  previewReturnMode: 'preview',
  previewReturnViewMode: 'left',
  compareCandidateIds: [],
  compareItemIds: [],
  compareSourceItems: [],
  selectedItemIds: [],
  copiedItemId: null,
  copyFeedbackSource: null,
  copyFeedbackToken: (state.copyFeedbackToken || 0) + 1,
  generatingAI: null,
  ocrProcessing: null,
  editingNoteId: null,
  editNote: '',
  addingTagItemId: null,
  newTagInput: '',
  isQuickInputOpen: false,
  showEditModal: false,
  editingItem: null,
  editModalInitialFocus: null,
  shareModalItem: null,
  shareResult: null,
  shareLoading: false,
  shareError: null,
  sharePendingConfirm: false,
  sharePendingData: null,
  shareConfig: null,
});

export const createRuntimeActions = (set, clearHistorySnapshot, get = null) => ({
  // Used by Settings -> "Clear All Data" (`clear_all_data`): removes clipboard records only,
  // preserving lock password state, integration settings, and user custom AI prompts.
  resetClipboardDataState: () => {
    clearHistorySnapshot();
    clearCodeDetectionCache();
    if (typeof get === 'function') {
      get()?.closeShareModal?.();
    }
    try {
      CLIPBOARD_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
    } catch {
      // Ignore storage errors during reset.
    }
    set((state) => buildClearedClipboardState(state));
  },

  // Used by LockScreen -> "Forgot Password / Reset All Data" (`reset_all_data`):
  // wipes clipboard data, lock password, integration configs, and local custom AI prompts.
  resetRuntimeStateAfterDataReset: () => {
    clearHistorySnapshot();
    clearCodeDetectionCache();
    if (typeof get === 'function') {
      get()?.closeShareModal?.();
    }
    try {
      [
        ...CLIPBOARD_STORAGE_KEYS,
        ...EXTRA_USER_STORAGE_KEYS,
      ].forEach((key) => localStorage.removeItem(key));
    } catch {
      // Ignore storage errors during reset.
    }
    set((state) => ({
      ...buildClearedClipboardState(state),
      emailRelayConfig: null,
      emailRelayEnabled: false,
      aiEnabled: false,
      ocrEnabled: false,
      hasPassword: false,
      isLocked: false,
      lockEpoch: (state.lockEpoch || 0) + 1,
    }));
  },
});
