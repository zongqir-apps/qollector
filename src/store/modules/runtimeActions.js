import { buildItemDerivations } from './itemsIndex';
import {
  COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
  HISTORY_RECENT_SEARCHES_STORAGE_KEY,
  QUICK_NOTE_DRAFT_STORAGE_KEY,
  WORKBENCH_RECENT_SEARCHES_STORAGE_KEY,
} from '../../constants/storageKeys';

export const createRuntimeActions = (set, clearHistorySnapshot) => ({
  resetRuntimeStateAfterDataReset: () => {
    clearHistorySnapshot();
    try {
      localStorage.removeItem(QUICK_NOTE_DRAFT_STORAGE_KEY);
      localStorage.removeItem(HISTORY_RECENT_SEARCHES_STORAGE_KEY);
      localStorage.removeItem(COLLECTION_RECENT_SEARCHES_STORAGE_KEY);
      localStorage.removeItem(WORKBENCH_RECENT_SEARCHES_STORAGE_KEY);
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
