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

export const createFilterActions = (set, get) => ({
  setSearchQuery: (q) => set((state) => (
    state.searchQuery === q ? {} : { searchQuery: q, selectedItemIds: [] }
  )),
  setCollectionSearchQuery: (q) => set((state) => (
    state.collectionSearchQuery === q ? {} : { collectionSearchQuery: q, selectedItemIds: [] }
  )),
  addHistoryRecentSearch: (query) => {
    const normalizedQuery = String(query || '').trim();
    if (!normalizedQuery) return [];

    let nextEntries = [];
    set((state) => {
      nextEntries = recordHistoryRecentSearch(state.historyRecentSearches, normalizedQuery);
      persistHistoryRecentSearches(nextEntries);
      return {
        historyRecentSearches: nextEntries,
      };
    });
    return nextEntries;
  },
  removeHistoryRecentSearch: (query) => {
    set((state) => {
      const nextEntries = removeHistoryRecentSearch(state.historyRecentSearches, query);
      persistHistoryRecentSearches(nextEntries);
      return {
        historyRecentSearches: nextEntries,
      };
    });
  },
  clearHistoryRecentSearches: () => set(() => {
    persistHistoryRecentSearches([]);
    return {
      historyRecentSearches: [],
    };
  }),
  addCollectionRecentSearch: (query) => {
    const normalizedQuery = String(query || '').trim();
    if (!normalizedQuery) return [];

    let nextEntries = [];
    set((state) => {
      nextEntries = recordHistoryRecentSearch(state.collectionRecentSearches, normalizedQuery);
      persistCollectionRecentSearches(nextEntries);
      return {
        collectionRecentSearches: nextEntries,
      };
    });
    return nextEntries;
  },
  removeCollectionRecentSearch: (query) => {
    set((state) => {
      const nextEntries = removeHistoryRecentSearch(state.collectionRecentSearches, query);
      persistCollectionRecentSearches(nextEntries);
      return {
        collectionRecentSearches: nextEntries,
      };
    });
  },
  clearCollectionRecentSearches: () => set(() => {
    persistCollectionRecentSearches([]);
    return {
      collectionRecentSearches: [],
    };
  }),
  setSelectedType: (t) => set((state) => (
    state.selectedType === t ? {} : { selectedType: t, selectedItemIds: [] }
  )),
  setSelectedTags: (tags) => set({ selectedTags: tags, selectedItemIds: [] }),
  setShowFavoritesOnly: (v) => set((state) => {
    const next = resolveBooleanUpdate(v, state.showFavoritesOnly);
    return next === state.showFavoritesOnly
      ? { showFavoritesOnly: next }
      : { showFavoritesOnly: next, selectedItemIds: [] };
  }),
  setShowTagFilter: (v) => set({ showTagFilter: v }),
  setTagSearchQuery: (q) => set({ tagSearchQuery: q }),

  toggleTagFilter: (tag) => {
    const { selectedTags } = get();
    set({
      selectedTags: selectedTags.includes(tag)
        ? selectedTags.filter((value) => value !== tag)
        : [...selectedTags, tag],
      selectedItemIds: [],
    });
  },

  handleTagClick: (tag) => {
    const { selectedTags } = get();
    set({
      selectedTags: selectedTags.includes(tag)
        ? selectedTags.filter((value) => value !== tag)
        : [...selectedTags, tag],
      selectedItemIds: [],
    });
  },
});
