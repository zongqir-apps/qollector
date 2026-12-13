import {
  COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
  HISTORY_RECENT_SEARCHES_STORAGE_KEY,
} from '../../constants/storageKeys.js';
import { safeRemoveStorageItem } from '../../utils/safeStorage.js';
import { hasReservedTagPrefix } from '../../utils/tagHelpers.js';
import {
  persistCollectionRecentSearches,
  persistHistoryRecentSearches,
  recordHistoryRecentSearch,
  removeHistoryRecentSearch,
} from './searchHistory.js';

const resolveBooleanUpdate = (updater, currentValue) => {
  const nextValue = typeof updater === 'function'
    ? updater(currentValue)
    : updater;
  return Boolean(nextValue);
};

const createRecentSearchActions = (set, stateKey, storageKey, persistFn) => ({
  add: (query) => {
    const normalizedQuery = String(query || '').trim();
    if (!normalizedQuery) return [];
    let nextEntries = [];
    set((state) => {
      nextEntries = recordHistoryRecentSearch(state[stateKey], normalizedQuery);
      if (!state.hasPassword) {
        persistFn(nextEntries);
      }
      return { [stateKey]: nextEntries };
    });
    return nextEntries;
  },
  remove: (query) => {
    set((state) => {
      const nextEntries = removeHistoryRecentSearch(state[stateKey], query);
      if (!state.hasPassword) {
        persistFn(nextEntries);
      }
      return { [stateKey]: nextEntries };
    });
  },
  clear: () => set((state) => {
    if (state.hasPassword) {
      safeRemoveStorageItem(storageKey);
    } else {
      persistFn([]);
    }
    return { [stateKey]: [] };
  }),
});

export const createFilterActions = (set, get) => {
  const historyRecent = createRecentSearchActions(
    set,
    'historyRecentSearches',
    HISTORY_RECENT_SEARCHES_STORAGE_KEY,
    persistHistoryRecentSearches,
  );
  const collectionRecent = createRecentSearchActions(
    set,
    'collectionRecentSearches',
    COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
    persistCollectionRecentSearches,
  );

  const toggleTagFilter = (tag) => {
    const normalized = typeof tag === 'string' ? tag.trim() : '';
    if (!normalized) return;
    const { selectedTags } = get();
    set({
      selectedTags: selectedTags.includes(normalized)
        ? selectedTags.filter((value) => value !== normalized)
        : [...selectedTags, normalized],
      selectedItemIds: [],
      focusedIndex: -1,
    });
  };

  return {
    setSearchQuery: (q) => set((state) => (
      state.searchQuery === q ? {} : { searchQuery: q, selectedItemIds: [], focusedIndex: -1 }
    )),
    setCollectionSearchQuery: (q) => set((state) => (
      state.collectionSearchQuery === q ? {} : { collectionSearchQuery: q, selectedItemIds: [], focusedIndex: -1 }
    )),
    setCollectionSelectedType: (t) => set((state) => (
      state.collectionSelectedType === t ? {} : { collectionSelectedType: t, selectedItemIds: [], focusedIndex: -1 }
    )),
    addHistoryRecentSearch: historyRecent.add,
    removeHistoryRecentSearch: historyRecent.remove,
    clearHistoryRecentSearches: historyRecent.clear,
    addCollectionRecentSearch: collectionRecent.add,
    removeCollectionRecentSearch: collectionRecent.remove,
    clearCollectionRecentSearches: collectionRecent.clear,
    setSelectedType: (t) => set((state) => (
      state.selectedType === t ? {} : { selectedType: t, selectedItemIds: [], focusedIndex: -1 }
    )),
    setSelectedTags: (tags) => set((state) => {
      const next = Array.isArray(tags) ? tags : [];
      if (next.length === state.selectedTags.length && next.every((v, i) => v === state.selectedTags[i])) {
        return {};
      }
      return { selectedTags: next, selectedItemIds: [], focusedIndex: -1 };
    }),
    setCollectionSelectedTags: (tagsOrUpdater) => set((state) => {
      const current = Array.isArray(state.collectionSelectedTags) ? state.collectionSelectedTags : [];
      const rawNext = typeof tagsOrUpdater === 'function' ? tagsOrUpdater(current) : tagsOrUpdater;
      const next = Array.isArray(rawNext) ? rawNext : [];
      if (next.length === current.length && next.every((v, i) => v === current[i])) {
        return {};
      }
      return { collectionSelectedTags: next, selectedItemIds: [], focusedIndex: -1 };
    }),
    toggleCollectionTag: (tag) => {
      const normalized = typeof tag === 'string' ? tag.trim() : '';
      // Collection tag rail only filters user tags (never inject system/AI tags or phantom Mini filters).
      if (!normalized || hasReservedTagPrefix(normalized)) return;
      set((state) => {
        if (state.isMiniMode) return {};
        const current = Array.isArray(state.collectionSelectedTags) ? state.collectionSelectedTags : [];
        return {
          collectionSelectedTags: current.includes(normalized)
            ? current.filter((value) => value !== normalized)
            : [...current, normalized],
          selectedItemIds: [],
          focusedIndex: -1,
        };
      });
    },
    setShowFavoritesOnly: (v) => set((state) => {
      const next = resolveBooleanUpdate(v, state.showFavoritesOnly);
      if (next === state.showFavoritesOnly) return {};
      return {
        showFavoritesOnly: next,
        selectedItemIds: [],
        focusedIndex: -1,
        ...(next ? { showTagFilter: false, tagSearchQuery: '' } : {}),
      };
    }),
    setShowTagFilter: (v) => set((state) => {
      const next = Boolean(v);
      if (state.showTagFilter === next) return {};
      return next ? { showTagFilter: true } : { showTagFilter: false, tagSearchQuery: '' };
    }),
    setTagSearchQuery: (q) => set((state) => (
      state.tagSearchQuery === q ? {} : { tagSearchQuery: q }
    )),
    toggleTagFilter,
    // Alias kept for backwards compatibility across view components
    handleTagClick: toggleTagFilter,
  };
};
