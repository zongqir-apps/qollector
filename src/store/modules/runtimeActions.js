import { buildItemDerivations } from './itemsIndex.js';
import { clearCodeDetectionCache } from '../../services/codeDetectionService.js';
import { clearShareCache } from './shareCache.js';
import { clearCopyFeedbackTimer } from './copyFeedback.js';
import { safeRemoveStorageKeys } from '../../utils/safeStorage.js';
import {
  AI_CUSTOM_ACTIONS_STORAGE_KEY,
  AI_LEGACY_CUSTOM_ACTIONS_V2_STORAGE_KEY,
  AI_PRESET_OVERRIDES_STORAGE_KEY,
  COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
  HISTORY_RECENT_SEARCHES_STORAGE_KEY,
  HISTORY_STREAM_ENABLED_STORAGE_KEY,
  LEGACY_CLEANUP_STORAGE_KEYS,
  QUICK_NOTE_COLOR_STORAGE_KEY,
  QUICK_NOTE_DRAFT_STORAGE_KEY,
} from '../../constants/storageKeys.js';

const SENSITIVE_CLIPBOARD_STORAGE_KEYS = [
  QUICK_NOTE_DRAFT_STORAGE_KEY,
  HISTORY_RECENT_SEARCHES_STORAGE_KEY,
  COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
];

const EXTRA_USER_STORAGE_KEYS = [
  AI_CUSTOM_ACTIONS_STORAGE_KEY,
  AI_PRESET_OVERRIDES_STORAGE_KEY,
  AI_LEGACY_CUSTOM_ACTIONS_V2_STORAGE_KEY,
  QUICK_NOTE_COLOR_STORAGE_KEY,
];

export const scrubSensitiveLocalStorage = ({
  includeLayoutPrefs = false,
  includeUserPrefs = false,
} = {}) => {
  safeRemoveStorageKeys([
    ...SENSITIVE_CLIPBOARD_STORAGE_KEYS,
    ...LEGACY_CLEANUP_STORAGE_KEYS,
    ...(includeLayoutPrefs ? [HISTORY_STREAM_ENABLED_STORAGE_KEY] : []),
    ...(includeUserPrefs ? EXTRA_USER_STORAGE_KEYS : []),
  ]);
};

export const buildClearedClipboardState = (state) => ({
  items: [],
  ...buildItemDerivations([]),
  historyRecentSearches: [],
  collectionRecentSearches: [],
  searchQuery: '',
  debouncedSearchQuery: '',
  collectionSearchQuery: '',
  collectionSelectedType: 'all',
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
  lastCopyWasAutoPaste: false,
  lastCopyFailureReason: null,
  copyFeedbackToken: (state.copyFeedbackToken || 0) + 1,
  generatingAI: null,
  generatingAiIds: [],
  ocrProcessing: null,
  ocrProcessingIds: [],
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
    clearShareCache();
    clearCopyFeedbackTimer();
    if (typeof get === 'function') {
      const current = get();
      if (typeof current?.cancelShareRequests === 'function') {
        current.cancelShareRequests();
      } else {
        current?.closeShareModal?.();
      }
    }
    scrubSensitiveLocalStorage({ includeLayoutPrefs: true, includeUserPrefs: false });
    set((state) => buildClearedClipboardState(state));
  },

  // Used by LockScreen -> "Forgot Password / Reset All Data" (`reset_all_data`):
  // wipes clipboard data, lock password, integration configs, and local custom AI prompts (including v2).
  resetRuntimeStateAfterDataReset: () => {
    clearHistorySnapshot();
    clearCodeDetectionCache();
    clearShareCache();
    clearCopyFeedbackTimer();
    if (typeof get === 'function') {
      const current = get();
      if (typeof current?.cancelShareRequests === 'function') {
        current.cancelShareRequests();
      } else {
        current?.closeShareModal?.();
      }
    }
    scrubSensitiveLocalStorage({ includeLayoutPrefs: true, includeUserPrefs: true });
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
