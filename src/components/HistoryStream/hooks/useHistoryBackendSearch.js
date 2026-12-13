import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PinyinMatch from 'pinyin-match';
import { getTags, getSourceApp, buildSourceTag, buildTypeTag, hasReservedTagPrefix } from '../../../utils/tagHelpers';
import { buildSearchRequest } from '../../../utils/searchRequestBuilder';
import { searchItems } from '../../../services/clipboardService';
import useBackendUserTags from '../../../hooks/useBackendUserTags';
import {
  isPinyinEligibleTerm,
  PINYIN_SCAN_CHAR_LIMIT,
  tokenizeSearchQuery,
} from '../../../utils/searchExplain.js';

const MEMORY_PROBE_PREFIX = '[MemoryProbe]';
const HISTORY_SEARCH_DEBOUNCE_MS = 150;
const HISTORY_RECENT_SEARCH_COMMIT_MS = 650;
const HISTORY_SEARCH_PAGE_SIZE = 200;
const HISTORY_SEARCH_MAX_LIMIT = 2000;
const normalizeText = (value) => (typeof value === 'string' ? value : '');

const itemMatchesFilterSnapshot = (item, snapshot, t) => {
  const queryTerms = tokenizeSearchQuery(snapshot?.searchQuery || '');
  if (queryTerms.length > 0) {
    const itemTags = getTags(item.tags);
    const sourceApp = getSourceApp(item.metadata);
    const sourceTag = buildSourceTag(sourceApp, t);
    const typeTag = buildTypeTag(item.type_, t);
    const typeLabel = item.code_language
      ? t('search.typeFilter.code')
      : t(`search.typeFilter.${item.type_ || 'text'}`);

    const searchTarget = [
      item.content,
      item.user_note,
      item.ocr_text,
      itemTags.join(' '),
      sourceApp,
      sourceTag,
      typeTag,
      typeLabel,
      item.type_,
      item.code_language,
    ]
      .filter(Boolean)
      .join('\n')
      .toLowerCase();

    if (!queryTerms.some((term) => searchTarget.includes(term))) {
      return false;
    }
  }

  const selectedType = normalizeText(snapshot?.selectedType || 'all');
  if (selectedType === 'code') {
    if (!item.code_language) return false;
  } else if (selectedType !== 'all' && item.type_ !== selectedType) {
    return false;
  }

  if (snapshot?.showFavoritesOnly && !item.is_favorite) return false;

  const selectedTags = Array.isArray(snapshot?.selectedTags) ? snapshot.selectedTags : [];
  if (selectedTags.length > 0) {
    const itemTags = getTags(item.tags);
    const sourceTag = buildSourceTag(getSourceApp(item.metadata), t);
    const typeTag = buildTypeTag(item.type_, t);
    const allItemTags = [...itemTags, ...(sourceTag ? [sourceTag] : []), ...(typeTag ? [typeTag] : [])];
    if (!selectedTags.some((tag) => allItemTags.includes(tag))) return false;
  }

  return true;
};

export default function useHistoryBackendSearch({
  t,
  items,
  itemsRevision,
  searchQuery,
  collectionSearchQuery,
  debouncedSearchQuery,
  setDebouncedSearchQuery,
  addHistoryRecentSearch,
  addCollectionRecentSearch,
  selectedType,
  selectedTags,
  showFavoritesOnly,
  isCollectionMode,
  showTagFilter,
  tagSearchQuery,
  hasQuickTagPopover,
  loadMore,
}) {
  const lastFilterProbeLogAtRef = useRef(0);

  const [backendSearchState, setBackendSearchState] = useState(() => ({
    queryKey: '',
    request: null,
    items: null,
    error: '',
  }));
  const [backendSearchRefreshNonce, setBackendSearchRefreshNonce] = useState(0);
  const [searchPagination, setSearchPagination] = useState(() => ({
    request: null,
    limit: HISTORY_SEARCH_PAGE_SIZE,
  }));

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, HISTORY_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery, setDebouncedSearchQuery]);

  useEffect(() => {
    const normalizedQuery = typeof debouncedSearchQuery === 'string' ? debouncedSearchQuery.trim() : '';
    if (!normalizedQuery) return undefined;
    const timer = window.setTimeout(() => {
      addHistoryRecentSearch(normalizedQuery);
    }, HISTORY_RECENT_SEARCH_COMMIT_MS);
    return () => window.clearTimeout(timer);
  }, [addHistoryRecentSearch, debouncedSearchQuery]);

  useEffect(() => {
    const normalizedCollectionQuery = typeof collectionSearchQuery === 'string' ? collectionSearchQuery.trim() : '';
    if (!isCollectionMode || !normalizedCollectionQuery) return undefined;
    const timer = window.setTimeout(() => {
      addCollectionRecentSearch(normalizedCollectionQuery);
    }, HISTORY_RECENT_SEARCH_COMMIT_MS);
    return () => window.clearTimeout(timer);
  }, [addCollectionRecentSearch, collectionSearchQuery, isCollectionMode]);

  const backendSearchRequest = useMemo(() => buildSearchRequest({
    queryText: debouncedSearchQuery,
    selectedType,
    selectedTags,
    showFavoritesOnly,
    selectedDateRange: null,
    t,
  }), [debouncedSearchQuery, selectedType, selectedTags, showFavoritesOnly, t]);

  const effectiveSearchLimit = searchPagination.request === backendSearchRequest
    ? searchPagination.limit
    : HISTORY_SEARCH_PAGE_SIZE;

  const isBackendQueryActive = !showFavoritesOnly && backendSearchRequest.shouldQueryBackend;
  const activeSearchQueryKey = useMemo(() => (
    isBackendQueryActive
      ? JSON.stringify({
        query: backendSearchRequest.query,
        filters: backendSearchRequest.filters,
        limit: effectiveSearchLimit,
        rev: itemsRevision,
        nonce: backendSearchRefreshNonce,
      })
      : ''
  ), [
    isBackendQueryActive,
    backendSearchRequest,
    effectiveSearchLimit,
    itemsRevision,
    backendSearchRefreshNonce,
  ]);

  const isSearching = Boolean(isBackendQueryActive && backendSearchState.queryKey !== activeSearchQueryKey);
  const isCurrentRequestSettled = backendSearchState.request === backendSearchRequest;
  // Keep previous results mounted while a new query/filter is in flight so Virtuoso never unmounts/flashes.
  const backendSearchResults = isBackendQueryActive
    ? (isCurrentRequestSettled
      ? backendSearchState.items
      : (Array.isArray(backendSearchState.items) ? backendSearchState.items : null))
    : null;
  const backendSearchError = isBackendQueryActive && isCurrentRequestSettled
    ? backendSearchState.error
    : '';

  const updateBackendSearchResults = useCallback((updater) => {
    setBackendSearchState((prev) => {
      if (!Array.isArray(prev.items)) return prev;
      const nextItems = typeof updater === 'function' ? updater(prev.items) : updater;
      return { ...prev, items: nextItems };
    });
  }, []);

  // Only block-render spinner on initial fetch for a new query/filter; keep Virtuoso mounted
  // during pagination expansion (limit 200 -> 400) and background itemsRevision refreshes.
  const isBackendSearchPending = isBackendQueryActive && backendSearchResults === null;

  // Reset stale search state during render when leaving backend query mode so a future search
  // never flashes stale results without triggering synchronous setState inside an effect.
  if (
    !isBackendQueryActive
    && (backendSearchState.items !== null || backendSearchState.queryKey !== '' || backendSearchState.error !== '')
  ) {
    setBackendSearchState({ queryKey: '', request: null, items: null, error: '' });
  }

  useEffect(() => {
    // CollectionBoard owns its own decoupled backend filter query; skip duplicate query in collection mode.
    if (!isBackendQueryActive) {
      return undefined;
    }
    let cancelled = false;
    searchItems(backendSearchRequest.query, effectiveSearchLimit, backendSearchRequest.filters)
      .then((results) => {
        if (!cancelled) {
          setBackendSearchState({
            queryKey: activeSearchQueryKey,
            request: backendSearchRequest,
            items: Array.isArray(results) ? results : [],
            error: '',
          });
        }
      })
      .catch((err) => {
        console.error('[History] backend filtered search failed:', err);
        if (!cancelled) {
          const message = typeof err === 'string' ? err : String(err?.message || err || '');
          setBackendSearchState({
            queryKey: activeSearchQueryKey,
            request: backendSearchRequest,
            items: [],
            error: message || t('search.queryFailed'),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isBackendQueryActive, activeSearchQueryKey, backendSearchRequest, effectiveSearchLimit, t]);

  const shouldLoadFilterTags = !showFavoritesOnly && showTagFilter;
  const rawFilterBackendTags = useBackendUserTags({
    enabled: shouldLoadFilterTags,
    query: tagSearchQuery.trim(),
    refreshKey: itemsRevision,
    limit: 120,
    debounceMs: 180,
  });
  const rawQuickPopoverTags = useBackendUserTags({
    enabled: Boolean(hasQuickTagPopover),
    query: '',
    refreshKey: itemsRevision,
    limit: 120,
    debounceMs: 80,
  });

  const localFallbackUserTags = useMemo(() => {
    if (!shouldLoadFilterTags && !hasQuickTagPopover) return [];
    const fallbackUserTags = new Set();
    items.forEach((item) => {
      getTags(item.tags).forEach((tag) => {
        if (!hasReservedTagPrefix(tag)) fallbackUserTags.add(tag);
      });
    });
    return Array.from(fallbackUserTags).sort();
  }, [hasQuickTagPopover, items, shouldLoadFilterTags]);

  const normalizeTagList = useCallback((rawList) => {
    const seen = new Set();
    const out = [];
    (rawList || []).forEach((tag) => {
      if (typeof tag !== 'string') return;
      const normalized = tag.trim();
      if (!normalized || hasReservedTagPrefix(normalized) || seen.has(normalized)) return;
      seen.add(normalized);
      out.push(normalized);
    });
    return out;
  }, []);

  const filterUserTags = useMemo(() => {
    if (!shouldLoadFilterTags) return [];
    const normalized = normalizeTagList(rawFilterBackendTags);
    return normalized.length > 0
      ? normalized
      : (!tagSearchQuery.trim() ? localFallbackUserTags : []);
  }, [localFallbackUserTags, normalizeTagList, rawFilterBackendTags, shouldLoadFilterTags, tagSearchQuery]);

  // Decoupled unfiltered user tag catalog for QuickTagPopover so SearchBar's tagSearchQuery never filters popover suggestions.
  const pureUserTags = useMemo(() => {
    if (!hasQuickTagPopover) return [];
    const normalized = normalizeTagList(rawQuickPopoverTags);
    return normalized.length > 0 ? normalized : localFallbackUserTags;
  }, [hasQuickTagPopover, localFallbackUserTags, normalizeTagList, rawQuickPopoverTags]);

  const allTags = useMemo(() => {
    if (!shouldLoadFilterTags) return [];
    const sourceTags = new Set();
    const typeTags = new Set();

    items.forEach((item) => {
      const sourceTag = buildSourceTag(getSourceApp(item.metadata), t);
      if (sourceTag) sourceTags.add(sourceTag);

      const typeTag = buildTypeTag(item.type_, t);
      if (typeTag) typeTags.add(typeTag);
    });

    return [
      ...Array.from(typeTags).sort(),
      ...filterUserTags,
      ...Array.from(sourceTags).sort(),
    ];
  }, [shouldLoadFilterTags, items, filterUserTags, t]);

  const filteredTagsList = useMemo(() => {
    if (!tagSearchQuery.trim()) return allTags;
    const query = tagSearchQuery.toLowerCase();
    return allTags.filter((tag) => tag.toLowerCase().includes(query));
  }, [allTags, tagSearchQuery]);

  const filteredItems = useMemo(() => {
    if (backendSearchError) {
      return [];
    }
    const normalizedQuery = backendSearchRequest.query.toLowerCase();
    const shouldUseBackendBase = Array.isArray(backendSearchResults);
    if (!showFavoritesOnly && backendSearchRequest.shouldQueryBackend && !shouldUseBackendBase) {
      return [];
    }
    const baseItems = shouldUseBackendBase ? backendSearchResults : items;
    let result = baseItems;

    if (normalizedQuery.length > 0) {
      const seenIds = new Set(baseItems.map((item) => item.id));
      const pinyinSupplemental = [];
      if (isPinyinEligibleTerm(normalizedQuery)) {
        const structuredSnapshot = {
          searchQuery: '',
          selectedType,
          selectedTags,
          showFavoritesOnly,
        };
        for (const item of items) {
          if (!item || seenIds.has(item.id)) continue;
          if (!itemMatchesFilterSnapshot(item, structuredSnapshot, t)) continue;
          const note = item.user_note || '';
          const content = typeof item.content === 'string' ? item.content : '';
          const tags = typeof item.tags === 'string' ? item.tags : '';
          if (
            (note && PinyinMatch.match(note.slice(0, PINYIN_SCAN_CHAR_LIMIT), normalizedQuery))
            || (tags && PinyinMatch.match(tags.slice(0, PINYIN_SCAN_CHAR_LIMIT), normalizedQuery))
            || (content && PinyinMatch.match(content.slice(0, PINYIN_SCAN_CHAR_LIMIT), normalizedQuery))
          ) {
            pinyinSupplemental.push(item);
          }
        }
      }

      const combined = pinyinSupplemental.length > 0 ? [...baseItems, ...pinyinSupplemental] : [...baseItems];
      const getNoteScore = (item) => {
        const note = (item?.user_note || '').trim().toLowerCase();
        if (!note || !normalizedQuery) return 0;
        if (note === normalizedQuery) return 3;
        if (note.startsWith(normalizedQuery)) return 2;
        if (note.includes(normalizedQuery)) return 1;
        return 0;
      };

      combined.sort((a, b) => {
        const scoreA = getNoteScore(a);
        const scoreB = getNoteScore(b);
        if (scoreA !== scoreB) return scoreB - scoreA;
        const favA = a.is_favorite ? 1 : 0;
        const favB = b.is_favorite ? 1 : 0;
        if (favA !== favB) return favB - favA;
        return (b.updated_at || 0) - (a.updated_at || 0);
      });
      result = combined;
    }

    return result;
  }, [
    items,
    backendSearchError,
    backendSearchResults,
    backendSearchRequest,
    selectedTags,
    selectedType,
    showFavoritesOnly,
    t,
  ]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const now = Date.now();
    if (now - lastFilterProbeLogAtRef.current < 800) return;

    const hasSearch = backendSearchRequest.query.length > 0;
    const shouldLog =
      hasSearch
      || selectedTags.length > 0
      || selectedType !== 'all'
      || showFavoritesOnly
      || items.length >= 100;
    if (!shouldLog) return;

    lastFilterProbeLogAtRef.current = now;
    console.log(`${MEMORY_PROBE_PREFIX} filter`, {
      totalItems: Array.isArray(backendSearchResults) ? backendSearchResults.length : items.length,
      resultItems: filteredItems.length,
      hasSearch,
      selectedTags: selectedTags.length,
      selectedType,
      showFavoritesOnly,
      backendSearch: Array.isArray(backendSearchResults),
      backendFilters: backendSearchRequest.hasStructuredFilters,
    });
  }, [
    backendSearchRequest,
    backendSearchResults,
    filteredItems.length,
    items.length,
    selectedTags.length,
    selectedType,
    showFavoritesOnly,
  ]);

  const handleEndReached = useCallback(() => {
    if (backendSearchRequest.shouldQueryBackend || Array.isArray(backendSearchResults)) {
      if (
        !isSearching
        && Array.isArray(backendSearchResults)
        && backendSearchResults.length >= effectiveSearchLimit
        && effectiveSearchLimit < HISTORY_SEARCH_MAX_LIMIT
      ) {
        setSearchPagination({
          request: backendSearchRequest,
          limit: Math.min(HISTORY_SEARCH_MAX_LIMIT, effectiveSearchLimit + HISTORY_SEARCH_PAGE_SIZE),
        });
      }
      return;
    }
    loadMore();
  }, [backendSearchRequest, backendSearchResults, isSearching, effectiveSearchLimit, loadMore]);

  const handleRetryHistorySearch = useCallback(() => {
    setBackendSearchRefreshNonce((current) => current + 1);
  }, []);

  return {
    backendSearchRequest,
    backendSearchResults,
    backendSearchError,
    isSearching,
    isBackendSearchPending,
    updateBackendSearchResults,
    pureUserTags,
    allTags,
    filteredTagsList,
    filteredItems,
    handleEndReached,
    handleRetryHistorySearch,
  };
}
