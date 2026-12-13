import {
  COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
  HISTORY_RECENT_SEARCHES_STORAGE_KEY,
} from '../../constants/storageKeys.js';
import { safeReadStorageJson, safeWriteStorageJson } from '../../utils/safeStorage.js';

export const MAX_HISTORY_RECENT_SEARCHES = 10;

const normalizeRecentSearchEntry = (entry) => {
  if (typeof entry !== 'string') return '';
  return entry.trim();
};

export const normalizeHistoryRecentSearches = (entries) => {
  const deduped = [];
  const seen = new Set();

  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    const normalized = normalizeRecentSearchEntry(entry);
    if (!normalized) return;
    const dedupeKey = normalized.toLocaleLowerCase();
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    deduped.push(normalized);
  });

  return deduped.slice(0, MAX_HISTORY_RECENT_SEARCHES);
};

export const readHistoryRecentSearches = () => (
  normalizeHistoryRecentSearches(safeReadStorageJson(HISTORY_RECENT_SEARCHES_STORAGE_KEY, []))
);

export const readCollectionRecentSearches = () => (
  normalizeHistoryRecentSearches(safeReadStorageJson(COLLECTION_RECENT_SEARCHES_STORAGE_KEY, []))
);

export const persistHistoryRecentSearches = (entries) => {
  safeWriteStorageJson(HISTORY_RECENT_SEARCHES_STORAGE_KEY, normalizeHistoryRecentSearches(entries));
};

export const persistCollectionRecentSearches = (entries) => {
  safeWriteStorageJson(COLLECTION_RECENT_SEARCHES_STORAGE_KEY, normalizeHistoryRecentSearches(entries));
};

export const recordHistoryRecentSearch = (entries, query) => {
  const normalizedQuery = normalizeRecentSearchEntry(query);
  if (!normalizedQuery) {
    return normalizeHistoryRecentSearches(entries);
  }

  return normalizeHistoryRecentSearches([
    normalizedQuery,
    ...(Array.isArray(entries) ? entries : []),
  ]);
};

export const removeHistoryRecentSearch = (entries, query) => {
  const normalizedQuery = normalizeRecentSearchEntry(query);
  if (!normalizedQuery) {
    return normalizeHistoryRecentSearches(entries);
  }

  const dedupeKey = normalizedQuery.toLocaleLowerCase();
  return normalizeHistoryRecentSearches(
    (Array.isArray(entries) ? entries : []).filter((entry) => (
      normalizeRecentSearchEntry(entry).toLocaleLowerCase() !== dedupeKey
    )),
  );
};
