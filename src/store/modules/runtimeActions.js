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

export const createRuntimeActions = (set, clearHistorySnapshot) => ({
  resetRuntimeStateAfterDataReset: () => {
    clearHistorySnapshot();
    clearCodeDetectionCache();
    try {
      [
        QUICK_NOTE_DRAFT_STORAGE_KEY,
        HISTORY_RECENT_SEARCHES_STORAGE_KEY,
        COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
        WORKBENCH_RECENT_SEARCHES_STORAGE_KEY,
        FILTER_VIEWS_STORAGE_KEY,
        WORKBENCH_FILTER_VIEWS_STORAGE_KEY,
        ACTIVE_WORKBENCH_ID_STORAGE_KEY,
        HISTORY_STREAM_ENABLED_STORAGE_KEY,
        ...EXTRA_USER_STORAGE_KEYS,
      ].forEach((key) => localStorage.removeItem(key));
    } catch {
      // Ignore storage errors during reset.
    }
    set((state) => ({
      items: [],
      ...buildItemDerivations([]),
      historyRecentSearches: [],
      collectionRecentSearches: [],
      searchQuery: '',
      debouncedSearchQuery: '',
      collectionSearchQuery: '',
      selectedType: 'all',
      selectedTags: [],
      showFavoritesOnly: false,
      focusedIndex: -1,
      loading: false,
      hasMore: false,
      loadingMore: false,
      historyLoadStopReason: null,
      itemsRevision: state.itemsRevision + 1,
      deletedItemIds: [],
      panelMode: 'idle',
      previewItem: null,
      previewReturnMode: 'preview',
      compareCandidateIds: [],
      compareItemIds: [],
      compareSourceItems: [],
      selectedItemIds: [],
      copiedItemId: null,
      copyFeedbackSource: null,
      copyFeedbackToken: state.copyFeedbackToken + 1,
      generatingAI: null,
      ocrProcessing: null,
      editingNoteId: null,
      editNote: '',
      addingTagItemId: null,
      newTagInput: '',
      isQuickInputOpen: false,
      showEditModal: false,
      editingItem: null,
      shareModalItem: null,
      shareResult: null,
      sharePendingData: null,
      shareConfig: null,
      emailRelayConfig: null,
      emailRelayEnabled: false,
      aiEnabled: false,
      ocrEnabled: false,
      hasPassword: false,
      isLocked: false,
    }));
  },
});
