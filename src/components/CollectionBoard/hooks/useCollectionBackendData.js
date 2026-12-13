import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getCollectionFavoriteItems,
  getUserTags as getUserTagsSvc,
  searchItemIds,
} from '../../../services/clipboardService';
import useAppStore from '../../../store/useAppStore';
import { getTags, hasReservedTagPrefix } from '../../../utils/tagHelpers';

export const COLLECTION_QUERY_PAGE_SIZE = 200;
const COLLECTION_FILTER_MAX_IDS = 5000;
const COLLECTION_SEARCH_DEBOUNCE_MS = 150;
const OPEN_ENDED_DATE_MAX_TS = 253402300799;

export const normalizeCollectionTag = (value) => (typeof value === 'string' ? value.trim() : '');
export const getCollectionUserTags = (item) => getTags(item?.tags).filter((tag) => !hasReservedTagPrefix(tag));

export default function useCollectionBackendData({
  t,
  language,
  searchQuery,
  selectedType,
  selectedDateRange,
  itemsRevision,
  isMiniMode,
  deletedItemIds,
}) {
  const selectedCollectionTags = useAppStore((s) => s.collectionSelectedTags);
  const setSelectedCollectionTags = useAppStore((s) => s.setCollectionSelectedTags);
  const inFlightReorderCountRef = useRef(0);
  const deferredSyncNeededRef = useRef(false);
  const [collectionRefreshNonce, setCollectionRefreshNonce] = useState(0);
  const markReorderStart = useCallback(() => {
    inFlightReorderCountRef.current += 1;
  }, []);
  const markReorderEnd = useCallback(() => {
    inFlightReorderCountRef.current = Math.max(0, inFlightReorderCountRef.current - 1);
    if (inFlightReorderCountRef.current === 0 && deferredSyncNeededRef.current) {
      deferredSyncNeededRef.current = false;
      setCollectionRefreshNonce((current) => current + 1);
    }
  }, []);
  const [collectionTagQuery, setCollectionTagQuery] = useState('');
  const [debouncedCollectionTagQuery, setDebouncedCollectionTagQuery] = useState('');
  const [backendCollectionUserTags, setBackendCollectionUserTags] = useState([]);
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');

  const [loadState, setLoadState] = useState(() => ({
    hasLoadedOnce: false,
    retryNonce: -1,
    loadKey: '',
    items: [],
    error: '',
  }));
  const [filterState, setFilterState] = useState(() => ({
    criteriaKey: '',
    retryNonce: -1,
    ids: null,
    error: '',
  }));

  const sessionUnfavoritedMapRef = useRef(new Map());

  const deletedItemIdSet = useMemo(
    () => new Set(Array.isArray(deletedItemIds) ? deletedItemIds : []),
    [deletedItemIds],
  );

  // Purge session-retained unfavorited references when items are explicitly deleted.
  useEffect(() => {
    if (deletedItemIdSet.size === 0 || sessionUnfavoritedMapRef.current.size === 0) return;
    deletedItemIdSet.forEach((id) => {
      sessionUnfavoritedMapRef.current.delete(id);
    });
  }, [deletedItemIdSet]);

  const normalizedSearchQuery = useMemo(
    () => (typeof searchQuery === 'string' ? searchQuery.trim() : ''),
    [searchQuery],
  );
  const normalizedSelectedType = useMemo(
    () => (typeof selectedType === 'string' ? selectedType.trim() : 'all'),
    [selectedType],
  );
  const selectedDateSignature = useMemo(() => (
    selectedDateRange
      ? `${selectedDateRange.start ?? ''}:${selectedDateRange.end ?? ''}`
      : ''
  ), [selectedDateRange]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(normalizedSearchQuery);
    }, COLLECTION_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [normalizedSearchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedCollectionTagQuery(collectionTagQuery.trim());
    }, 180);
    return () => clearTimeout(timer);
  }, [collectionTagQuery]);

  const activeLoadKey = `${itemsRevision}:${collectionRefreshNonce}`;

  useEffect(() => {
    // Skip overwriting optimistic drag-and-drop ordering while a reorder IPC is still in flight;
    // mark deferred sync so markReorderEnd triggers a clean refresh once settled.
    if (inFlightReorderCountRef?.current > 0) {
      deferredSyncNeededRef.current = true;
      return undefined;
    }
    let cancelled = false;
    getCollectionFavoriteItems()
      .then((results) => {
        if (cancelled) return;
        if (inFlightReorderCountRef?.current > 0) {
          deferredSyncNeededRef.current = true;
          return;
        }
        const freshList = Array.isArray(results) ? results : [];
        const deletedSet = new Set(useAppStore.getState().deletedItemIds || []);
        const freshIds = new Set(freshList.map((item) => item.id));
        const retainedMap = sessionUnfavoritedMapRef.current;

        let nextItems = freshList;
        if (retainedMap.size > 0) {
          freshIds.forEach((id) => retainedMap.delete(id));
          deletedSet.forEach((id) => retainedMap.delete(id));
          const merged = [...freshList];
          const entries = Array.from(retainedMap.values()).sort((a, b) => a.index - b.index);
          entries.forEach(({ item, index }) => {
            const insertAt = Math.min(Math.max(0, index), merged.length);
            merged.splice(insertAt, 0, {
              ...item,
              is_favorite: false,
              _sessionUnfavorited: true,
            });
          });
          nextItems = merged;
        }
        setLoadState({
          hasLoadedOnce: true,
          retryNonce: collectionRefreshNonce,
          loadKey: activeLoadKey,
          items: nextItems,
          error: '',
        });
      })
      .catch((error) => {
        if (cancelled) return;
        const message = typeof error === 'string' ? error : String(error?.message || error || '');
        setLoadState((prev) => ({
          hasLoadedOnce: true,
          retryNonce: collectionRefreshNonce,
          loadKey: activeLoadKey,
          items: prev.hasLoadedOnce ? prev.items : [],
          error: message,
        }));
      });

    return () => {
      cancelled = true;
    };
  }, [activeLoadKey, collectionRefreshNonce, inFlightReorderCountRef]);

  const backendItems = loadState.items;
  // Only report blocking loading state on initial load or explicit user retry;
  // background itemsRevision syncs refresh silently in place without flashing spinners.
  const backendLoading = !loadState.hasLoadedOnce || loadState.retryNonce !== collectionRefreshNonce;
  const backendError = loadState.loadKey === activeLoadKey ? loadState.error : '';

  const setBackendItems = useCallback((updater) => {
    setLoadState((prev) => ({
      ...prev,
      items: typeof updater === 'function' ? updater(prev.items) : updater,
    }));
  }, []);

  const orderedFavoriteItems = useMemo(
    () => backendItems.filter((item) => (
      !deletedItemIdSet.has(item.id)
      && (item.is_favorite !== false || Boolean(item._sessionUnfavorited))
    )),
    [backendItems, deletedItemIdSet],
  );

  const collectionAvailableTags = useMemo(() => {
    const availableSet = new Set();
    orderedFavoriteItems.forEach((item) => {
      getCollectionUserTags(item).forEach((tag) => availableSet.add(tag));
    });
    return Array.from(availableSet).sort((left, right) => (
      left.localeCompare(right, language || undefined, { sensitivity: 'base' })
    ));
  }, [orderedFavoriteItems, language]);

  const effectiveSelectedCollectionTags = useMemo(() => {
    if (isMiniMode || selectedCollectionTags.length === 0) return [];
    if (!loadState.hasLoadedOnce) return selectedCollectionTags;
    const allowed = new Set(collectionAvailableTags);
    return selectedCollectionTags.filter((tag) => allowed.has(tag));
  }, [isMiniMode, loadState.hasLoadedOnce, selectedCollectionTags, collectionAvailableTags]);

  const selectedTagSignature = useMemo(
    () => [...effectiveSelectedCollectionTags].sort((left, right) => left.localeCompare(right)).join('\u0001'),
    [effectiveSelectedCollectionTags],
  );

  const paginationScopeKey = `${selectedTagSignature}\u0002${normalizedSearchQuery}\u0002${normalizedSelectedType}\u0002${selectedDateSignature}`;
  const [paginationState, setPaginationState] = useState(() => ({
    scopeKey: paginationScopeKey,
    limit: COLLECTION_QUERY_PAGE_SIZE,
  }));
  const backendLimit = paginationState.scopeKey === paginationScopeKey
    ? paginationState.limit
    : COLLECTION_QUERY_PAGE_SIZE;

  // Only re-query user tags when tag query, data revision, or explicit refresh changes.
  useEffect(() => {
    let cancelled = false;
    getUserTagsSvc(debouncedCollectionTagQuery, 200, { onlyFavorite: true })
      .then((tags) => {
        if (cancelled) return;
        if (!Array.isArray(tags)) {
          setBackendCollectionUserTags([]);
          return;
        }
        setBackendCollectionUserTags(
          tags.filter((tag) => typeof tag === 'string' && tag.trim() && !hasReservedTagPrefix(tag)),
        );
      })
      .catch((error) => {
        console.error('[CollectionBoard] load favorite user tags failed:', error);
        if (!cancelled) setBackendCollectionUserTags([]);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedCollectionTagQuery, itemsRevision, collectionRefreshNonce]);

  const collectionBackendFilterRequest = useMemo(() => {
    const query = debouncedSearchQuery.trim();
    const filters = { is_favorite: true };

    if (normalizedSelectedType === 'code') {
      filters.require_code_language = true;
    } else if (normalizedSelectedType !== 'all') {
      filters.type_filter = normalizedSelectedType;
    }
    if (effectiveSelectedCollectionTags.length > 0) {
      filters.tag_filter = Array.from(new Set(effectiveSelectedCollectionTags));
    }

    const rawStart = selectedDateRange?.start;
    const rawEnd = selectedDateRange?.end;
    const rangeStart = (rawStart !== null && rawStart !== undefined && rawStart !== '')
      ? Number(rawStart)
      : Number.NaN;
    const rangeEnd = (rawEnd !== null && rawEnd !== undefined && rawEnd !== '')
      ? Number(rawEnd)
      : Number.NaN;
    const hasStart = Number.isFinite(rangeStart);
    const hasEnd = Number.isFinite(rangeEnd);
    if (hasStart || hasEnd) {
      filters.date_range = {
        start: hasStart ? rangeStart : 0,
        end: hasEnd ? rangeEnd : OPEN_ENDED_DATE_MAX_TS,
      };
    }

    const shouldQueryBackend = query.length > 0
      || normalizedSelectedType !== 'all'
      || effectiveSelectedCollectionTags.length > 0
      || hasStart
      || hasEnd;

    return { query, filters, shouldQueryBackend };
  }, [debouncedSearchQuery, normalizedSelectedType, effectiveSelectedCollectionTags, selectedDateRange]);

  const activeFilterCriteriaKey = useMemo(() => (
    collectionBackendFilterRequest.shouldQueryBackend
      ? JSON.stringify({
        query: collectionBackendFilterRequest.query,
        filters: collectionBackendFilterRequest.filters,
      })
      : ''
  ), [collectionBackendFilterRequest]);

  // Clear stale filter cache during render when leaving backend query mode so a future search
  // never flashes previous query results without triggering synchronous setState inside an effect.
  if (
    !collectionBackendFilterRequest.shouldQueryBackend
    && (filterState.criteriaKey !== '' || filterState.ids !== null || filterState.error !== '')
  ) {
    setFilterState({ criteriaKey: '', retryNonce: -1, ids: null, error: '' });
  }

  useEffect(() => {
    if (!collectionBackendFilterRequest.shouldQueryBackend) {
      return undefined;
    }

    let cancelled = false;
    searchItemIds(
      collectionBackendFilterRequest.query,
      COLLECTION_FILTER_MAX_IDS,
      collectionBackendFilterRequest.filters,
    )
      .then((matchedIds) => {
        if (cancelled) return;
        setFilterState({
          criteriaKey: activeFilterCriteriaKey,
          retryNonce: collectionRefreshNonce,
          ids: new Set(Array.isArray(matchedIds) ? matchedIds : []),
          error: '',
        });
      })
      .catch((error) => {
        console.error('[CollectionBoard] backend filter search failed:', error);
        if (!cancelled) {
          const message = typeof error === 'string' ? error : String(error?.message || error || '');
          setFilterState({
            criteriaKey: activeFilterCriteriaKey,
            retryNonce: collectionRefreshNonce,
            ids: null,
            error: message || t('collection.queryFailed'),
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeFilterCriteriaKey, collectionBackendFilterRequest, itemsRevision, collectionRefreshNonce, t]);

  const backendFiltering = Boolean(
    collectionBackendFilterRequest.shouldQueryBackend
    && (filterState.criteriaKey !== activeFilterCriteriaKey || filterState.retryNonce !== collectionRefreshNonce)
  );
  // Keep previous matched IDs while a new filter query is in flight so rapid keystrokes/tag toggles
  // never flash the full unfiltered favorites list; on filter error, never silently fall back to unfiltered items.
  const backendFilteredFavoriteIds = collectionBackendFilterRequest.shouldQueryBackend
    ? (filterState.ids instanceof Set ? filterState.ids : null)
    : null;
  const backendFilterError = collectionBackendFilterRequest.shouldQueryBackend
    && filterState.criteriaKey === activeFilterCriteriaKey
    ? filterState.error
    : '';

  const allFavoriteItems = useMemo(() => {
    if (!collectionBackendFilterRequest.shouldQueryBackend) {
      return orderedFavoriteItems;
    }
    if (backendFilterError) {
      return [];
    }
    if (!(backendFilteredFavoriteIds instanceof Set)) {
      return [];
    }
    return orderedFavoriteItems.filter((item) => (
      backendFilteredFavoriteIds.has(item.id) || Boolean(item._sessionUnfavorited)
    ));
  }, [
    collectionBackendFilterRequest.shouldQueryBackend,
    backendFilterError,
    orderedFavoriteItems,
    backendFilteredFavoriteIds,
  ]);

  const collectionItems = useMemo(
    () => allFavoriteItems.slice(0, backendLimit),
    [allFavoriteItems, backendLimit],
  );

  const allCollectionTags = useMemo(() => {
    const seenBackendTags = new Set();
    const normalizedBackendTags = [];
    backendCollectionUserTags.forEach((tag) => {
      if (typeof tag !== 'string') return;
      const normalized = tag.trim();
      if (!normalized || seenBackendTags.has(normalized)) return;
      seenBackendTags.add(normalized);
      normalizedBackendTags.push(normalized);
    });

    if (normalizedBackendTags.length > 0) {
      return normalizedBackendTags;
    }
    if (!debouncedCollectionTagQuery) {
      return collectionAvailableTags;
    }
    return [];
  }, [collectionAvailableTags, backendCollectionUserTags, debouncedCollectionTagQuery]);

  const collectionTagCounts = useMemo(() => {
    const counts = new Map();
    orderedFavoriteItems.forEach((item) => {
      getCollectionUserTags(item).forEach((tag) => {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      });
    });
    return counts;
  }, [orderedFavoriteItems]);

  const normalizedTagQuery = useMemo(
    () => collectionTagQuery.trim().toLowerCase(),
    [collectionTagQuery],
  );

  const visibleCollectionTags = useMemo(() => {
    if (!normalizedTagQuery) return allCollectionTags;
    return allCollectionTags.filter((tag) => tag.toLowerCase().includes(normalizedTagQuery));
  }, [allCollectionTags, normalizedTagQuery]);

  const patchCollectionItem = useCallback((targetId, patch) => {
    if (!targetId) return;
    setBackendItems((current) => current.map((candidate) => (
      candidate.id === targetId ? { ...candidate, ...patch } : candidate
    )));
  }, [setBackendItems]);

  const handleLoadMore = useCallback(() => {
    if (backendLoading || backendFiltering || allFavoriteItems.length <= collectionItems.length) return;
    setPaginationState({
      scopeKey: paginationScopeKey,
      limit: backendLimit + COLLECTION_QUERY_PAGE_SIZE,
    });
  }, [allFavoriteItems.length, backendFiltering, backendLimit, backendLoading, collectionItems.length, paginationScopeKey]);

  const handleRetryCollectionLoad = useCallback(() => {
    setCollectionRefreshNonce((current) => current + 1);
  }, []);

  const toggleRailTag = useCallback((tag) => {
    const normalized = normalizeCollectionTag(tag);
    if (!normalized) return;
    setSelectedCollectionTags((current) => (
      current.includes(normalized)
        ? current.filter((candidate) => candidate !== normalized)
        : [...current, normalized]
    ));
  }, [setSelectedCollectionTags]);

  return {
    selectedCollectionTags: effectiveSelectedCollectionTags,
    setSelectedCollectionTags,
    markReorderStart,
    markReorderEnd,
    collectionTagQuery,
    setCollectionTagQuery,
    normalizedSearchQuery,
    normalizedSelectedType,
    backendItems,
    setBackendItems,
    backendLoading,
    backendFiltering,
    backendError,
    backendFilterError,
    allFavoriteItems,
    collectionItems,
    allCollectionTags,
    totalCollectionTagsCount: collectionAvailableTags.length,
    visibleCollectionTags,
    collectionTagCounts,
    sessionUnfavoritedMapRef,
    patchCollectionItem,
    handleLoadMore,
    handleRetryCollectionLoad,
    toggleRailTag,
  };
}
