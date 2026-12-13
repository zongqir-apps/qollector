import { buildItemDerivations } from './itemsIndex';
import {
  ACTIVE_WORKBENCH_ID_STORAGE_KEY,
  COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
  FILTER_VIEWS_STORAGE_KEY,
  HISTORY_RECENT_SEARCHES_STORAGE_KEY,
  HISTORY_STREAM_ENABLED_STORAGE_KEY,
  QUICK_NOTE_DRAFT_STORAGE_KEY,
  WORKBENCH_FILTER_VIEWS_STORAGE_KEY,
  WORKBENCH_RECENT_SEARCHES_STORAGE_KEY,
} from '../../constants/storageKeys';

const EXTRA_USER_STORAGE_KEYS = [
  'qollect_ai_custom_actions_v3',
  'qollect_ai_preset_overrides_v3',
];

export const createRuntimeActions = (set, clearHistorySnapshot) => ({
  resetRuntimeStateAfterDataReset: () => {
    clearHistorySnapshot();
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
      loading: false,
      hasMore: true,
      loadingMore: false,
      historyLoadStopReason: null,
      itemsRevision: state.itemsRevision + 1,
      processedItemIds: new Set(),
      panelMode: 'idle',
      previewItem: null,
      previewReturnMode: 'preview',
      compareCandidateIds: [],
      compareItemIds: [],
      hoverPreviewItem: null,
      hoverPreviewPosition: null,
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
      showEditModal: false,
      editingItem: null,
      hasPassword: false,
    }));
  },
});
