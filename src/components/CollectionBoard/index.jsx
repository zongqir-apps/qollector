import { forwardRef, lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Virtuoso } from 'react-virtuoso';
import {
  ArrowUpDown,
  Check,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  getCollectionFavoriteItems,
  getUserTags as getUserTagsSvc,
  reorderCollectionFavoriteItems,
  searchItemIds,
} from '../../services/clipboardService';
import useAppStore from '../../store/useAppStore';
import { getTags } from '../../utils/tagHelpers';
import { withCardBackgroundInMetadata } from '../../utils/cardBackgrounds';
import {
  PREVIEW_CLICK_DELAY_MS,
  SORT_MODE_LONG_PRESS_MOVE_PX,
  SORT_MODE_LONG_PRESS_MS,
  shouldIgnoreCardDoubleClickTarget,
  shouldIgnoreLongPressTarget,
} from '../../utils/previewInteractionPolicy';
import { getCardTagPreviewLimit } from '../../utils/cardDensity';
import {
  PanelSummaryBadge,
  PanelSummaryFeedback,
  PanelSummaryRow,
  PanelSummaryText,
} from '../shared/PanelSummaryRow';
import CollectionCard from './CollectionCard';

const CollectionSortableGrid = lazy(() => import('./CollectionSortableGrid'));

const normalizeTag = (value) => (typeof value === 'string' ? value.trim() : '');
const getUserTags = (item) => getTags(item?.tags).filter((tag) => !tag.startsWith('AI:'));
const COLLECTION_QUERY_PAGE_SIZE = 200;
const COLLECTION_SEARCH_DEBOUNCE_MS = 150;
const OPEN_ENDED_DATE_MAX_TS = 253402300799;
const VIRTUOSO_INCREASE_VIEWPORT = { top: 200, bottom: 400 };

const moveItemInArray = (list, fromIndex, toIndex) => {
  const next = list.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
};

const CollectionVirtuosoScroller = forwardRef(
  /** @param {any} props @param {any} ref */
  function CollectionVirtuosoScroller(props, ref) {
    const { className = '', ...rest } = props;
    return <div ref={ref} className={`collection-grid list-mode ${className}`.trim()} {...rest} />;
  },
);

function CollectionBoard({
  searchQuery,
  selectedType,
  selectedDateRange,
  itemsRevision = 0,
  isMiniMode = false,
  timeTick,
  focusedIndex = -1,
  selectedItemIds = [],
  onToggleFavorite,
  onSetCardBackground,
  onOpenPreview,
  onOpenContextMenu,
  onVisibleItemsChange,
  onAddTagToItem,
  onOpenQuickNote,
  onCopy,
  onCopyPlainText,
  onCopyAndAutoPaste,
  onSetSelectedItemIds,
  onToggleSelectItem,
  onClearSelection,
  onResetFilters,
  onFilterStatusChange,
}) {
  const { t, i18n } = useTranslation();
  const deletedItemIds = useAppStore((s) => s.deletedItemIds);
  const [selectedCollectionTags, setSelectedCollectionTags] = useState([]);
  const [activeItemId, setActiveItemId] = useState(null);
  const [collectionTagQuery, setCollectionTagQuery] = useState('');
  const [debouncedCollectionTagQuery, setDebouncedCollectionTagQuery] = useState('');
  const [backendCollectionUserTags, setBackendCollectionUserTags] = useState([]);
  const [showTagEditor, setShowTagEditor] = useState(false);
  const [draftTag, setDraftTag] = useState('');
  const [tagEditorBusy, setTagEditorBusy] = useState(false);
  const [tagEditorFeedback, setTagEditorFeedback] = useState('');
  const [openColorPickerItemId, setOpenColorPickerItemId] = useState(null);
  const [collectionSortMode, setCollectionSortMode] = useState(false);
  const [collectionSortAnchorItemId, setCollectionSortAnchorItemId] = useState(null);
  const [backendLimit, setBackendLimit] = useState(COLLECTION_QUERY_PAGE_SIZE);
  const [backendItems, setBackendItems] = useState([]);
  const [backendLoading, setBackendLoading] = useState(false);
  const [backendFiltering, setBackendFiltering] = useState(false);
  const [backendError, setBackendError] = useState('');
  const [backendFilterError, setBackendFilterError] = useState('');
  const [collectionRefreshNonce, setCollectionRefreshNonce] = useState(0);
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [backendFilteredFavoriteIds, setBackendFilteredFavoriteIds] = useState(null);
  const [showSortEntryToast, setShowSortEntryToast] = useState(false);

  const colorPickerRef = useRef(null);
  const collectionGridRef = useRef(null);
  const virtuosoRef = useRef(null);
  const collectionCardRefsRef = useRef(new Map());
  const sessionUnfavoritedMapRef = useRef(new Map());
  const collectionSortAnchorRef = useRef(null);
  const collectionSortLongPressTimerRef = useRef(null);
  const collectionSortEntryToastTimerRef = useRef(null);
  const collectionCardClickTimerRef = useRef(null);
  const lastCollectionCardClickRef = useRef({ itemId: null, timestamp: 0 });
  const lastCollectionDoubleClickRef = useRef({ itemId: null, timestamp: 0 });
  const collectionSortLongPressPointerRef = useRef({ pointerId: null, x: 0, y: 0 });
  const suppressNextCardClickRef = useRef(false);
  const reorderSeqRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Purge session-retained unfavorited cards if they are explicitly deleted.
  useEffect(() => {
    if (!Array.isArray(deletedItemIds) || deletedItemIds.length === 0) return;
    if (sessionUnfavoritedMapRef.current.size === 0) return;
    const deletedSet = new Set(deletedItemIds);
    let removedAny = false;
    deletedSet.forEach((id) => {
      if (sessionUnfavoritedMapRef.current.delete(id)) {
        removedAny = true;
      }
    });
    if (removedAny) {
      setBackendItems((current) => current.filter((item) => !deletedSet.has(item.id)));
    }
  }, [deletedItemIds]);

  const isBackendBusy = backendLoading || backendFiltering;
  const backendStateError = backendFilterError || backendError;
  const isCollectionSortMode = !isMiniMode && collectionSortMode;
  const shouldUseDndLayout = !isMiniMode && isCollectionSortMode;
  const effectiveSelectedCollectionTags = useMemo(
    () => (isMiniMode ? [] : selectedCollectionTags),
    [isMiniMode, selectedCollectionTags],
  );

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

  const selectedTagSignature = useMemo(
    () => [...effectiveSelectedCollectionTags].sort((left, right) => left.localeCompare(right)).join('\u0001'),
    [effectiveSelectedCollectionTags],
  );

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

  useEffect(() => {
    setBackendLimit(COLLECTION_QUERY_PAGE_SIZE);
  }, [selectedTagSignature, normalizedSearchQuery, normalizedSelectedType, selectedDateSignature]);

  useEffect(() => {
    let cancelled = false;
    setBackendLoading(true);
    setBackendError('');
    setBackendFilterError('');
    getCollectionFavoriteItems()
      .then((results) => {
        if (cancelled) return;
        const freshList = Array.isArray(results) ? results : [];
        const deletedSet = new Set(useAppStore.getState().deletedItemIds || []);
        const freshIds = new Set(freshList.map((item) => item.id));
        const retainedMap = sessionUnfavoritedMapRef.current;

        // Reconcile any cards unfavorited during this session so they remain
        // visible in-place with an outline star until leaving Collection view.
        if (retainedMap.size > 0) {
          freshIds.forEach((id) => retainedMap.delete(id));
          deletedSet.forEach((id) => retainedMap.delete(id));
          const merged = [...freshList];
          const entries = Array.from(retainedMap.values()).sort((a, b) => a.index - b.index);
          entries.forEach(({ item, index }) => {
            const insertAt = Math.min(Math.max(0, index), merged.length);
            merged.splice(insertAt, 0, { ...item, is_favorite: false });
          });
          setBackendItems(merged);
        } else {
          setBackendItems(freshList);
        }
        setBackendError('');
      })
      .catch((error) => {
        if (cancelled) return;
        const message = typeof error === 'string' ? error : String(error?.message || error || '');
        setBackendError(message);
        setBackendFilterError('');
        setBackendItems([]);
      })
      .finally(() => {
        if (!cancelled) setBackendLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [itemsRevision, collectionRefreshNonce]);

  // Only re-query user tags when tag query, data revision, or explicit refresh changes —
  // NOT when local card background patches or drag reorders create a new backendItems array.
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
          tags.filter((tag) => typeof tag === 'string' && tag.trim() && !tag.startsWith('AI:')),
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

    return {
      query,
      filters,
      shouldQueryBackend,
    };
  }, [
    debouncedSearchQuery,
    normalizedSelectedType,
    effectiveSelectedCollectionTags,
    selectedDateRange,
  ]);

  useEffect(() => {
    if (!collectionBackendFilterRequest.shouldQueryBackend) {
      setBackendFilteredFavoriteIds(null);
      setBackendFiltering(false);
      setBackendFilterError('');
      return;
    }

    let cancelled = false;
    setBackendFiltering(true);
    const limit = Math.max(COLLECTION_QUERY_PAGE_SIZE, Math.min(6000, backendItems.length + 400));
    searchItemIds(collectionBackendFilterRequest.query, limit, collectionBackendFilterRequest.filters)
      .then((matchedIds) => {
        if (cancelled) return;
        const ids = new Set(Array.isArray(matchedIds) ? matchedIds : []);
        setBackendFilteredFavoriteIds(ids);
        setBackendFilterError('');
      })
      .catch((error) => {
        console.error('[CollectionBoard] backend filter search failed:', error);
        if (!cancelled) {
          const message = typeof error === 'string' ? error : String(error?.message || error || '');
          setBackendFilteredFavoriteIds(null);
          setBackendFilterError(message || t('collection.queryFailed'));
        }
      })
      .finally(() => {
        if (!cancelled) setBackendFiltering(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    collectionBackendFilterRequest,
    backendItems.length,
    itemsRevision,
    t,
    collectionRefreshNonce,
  ]);

  const orderedFavoriteItems = useMemo(
    () => backendItems.filter((item) => item.is_favorite !== false || sessionUnfavoritedMapRef.current.has(item.id)),
    [backendItems],
  );

  const allFavoriteItems = useMemo(() => {
    if (!(backendFilteredFavoriteIds instanceof Set)) {
      return orderedFavoriteItems;
    }
    return orderedFavoriteItems.filter((item) => backendFilteredFavoriteIds.has(item.id));
  }, [orderedFavoriteItems, backendFilteredFavoriteIds]);

  const collectionItems = useMemo(
    () => allFavoriteItems.slice(0, backendLimit),
    [allFavoriteItems, backendLimit],
  );
  const tagsSourceItems = useMemo(
    () => orderedFavoriteItems,
    [orderedFavoriteItems],
  );

  const itemsById = useMemo(() => {
    const map = new Map();
    collectionItems.forEach((item) => map.set(item.id, item));
    return map;
  }, [collectionItems]);
  const selectedItemIdSet = useMemo(() => new Set(selectedItemIds), [selectedItemIds]);
  const selectedCollectionTagSet = useMemo(
    () => new Set(selectedCollectionTags),
    [selectedCollectionTags],
  );
  const collectionItemIds = useMemo(
    () => collectionItems.map((item) => item.id),
    [collectionItems],
  );

  const collectionAvailableTags = useMemo(() => {
    const availableSet = new Set();
    tagsSourceItems.forEach((item) => {
      getUserTags(item).forEach((tag) => availableSet.add(tag));
    });
    return Array.from(availableSet).sort((left, right) => (
      left.localeCompare(right, i18n.language || undefined, { sensitivity: 'base' })
    ));
  }, [tagsSourceItems, i18n.language]);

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
    tagsSourceItems.forEach((item) => {
      getUserTags(item).forEach((tag) => {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      });
    });
    return counts;
  }, [tagsSourceItems]);

  const normalizedTagQuery = useMemo(
    () => collectionTagQuery.trim().toLowerCase(),
    [collectionTagQuery],
  );

  const visibleCollectionTags = useMemo(() => {
    if (!normalizedTagQuery) return allCollectionTags;
    return allCollectionTags.filter((tag) => tag.toLowerCase().includes(normalizedTagQuery));
  }, [allCollectionTags, normalizedTagQuery]);

  useEffect(() => {
    if (collectionItems.length === 0) {
      setActiveItemId(null);
      return;
    }
    if (activeItemId && itemsById.has(activeItemId)) return;
    setActiveItemId(collectionItems[0].id);
  }, [collectionItems, itemsById, activeItemId]);

  useEffect(() => {
    setSelectedCollectionTags((current) => {
      if (current.length === 0) return current;
      const allowed = new Set(collectionAvailableTags);
      const next = current.filter((tag) => allowed.has(tag));
      return next.length === current.length ? current : next;
    });
  }, [collectionAvailableTags]);

  useEffect(() => {
    if (!openColorPickerItemId) return undefined;
    const handlePointerDown = (event) => {
      if (colorPickerRef.current?.contains(event.target)) return;
      setOpenColorPickerItemId(null);
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [openColorPickerItemId]);

  useEffect(() => {
    if (!openColorPickerItemId) return;
    if (itemsById.has(openColorPickerItemId)) return;
    setOpenColorPickerItemId(null);
  }, [openColorPickerItemId, itemsById]);

  useEffect(() => {
    onVisibleItemsChange?.(collectionItems);
  }, [collectionItems, onVisibleItemsChange]);

  useEffect(() => {
    onFilterStatusChange?.({ busy: isBackendBusy, error: backendStateError });
  }, [isBackendBusy, backendStateError, onFilterStatusChange]);

  useEffect(() => {
    if (focusedIndex < 0 || focusedIndex >= collectionItems.length) return;
    const targetItem = collectionItems[focusedIndex];
    if (!targetItem?.id) return;
    setActiveItemId(targetItem.id);
    if (!shouldUseDndLayout && virtuosoRef.current?.scrollToIndex) {
      virtuosoRef.current.scrollToIndex({ index: focusedIndex, align: 'auto', behavior: 'auto' });
      return;
    }
    const node = collectionCardRefsRef.current.get(targetItem.id);
    node?.scrollIntoView?.({ block: 'nearest', behavior: 'auto' });
  }, [focusedIndex, collectionItems, shouldUseDndLayout]);

  const activeItem = activeItemId ? itemsById.get(activeItemId) : null;
  const truncatedCollectionQuery = useMemo(() => {
    if (!normalizedSearchQuery) return '';
    return normalizedSearchQuery.length > 16
      ? `${normalizedSearchQuery.slice(0, 16)}…`
      : normalizedSearchQuery;
  }, [normalizedSearchQuery]);

  const collectionFilterSummaryParts = useMemo(() => {
    const parts = [];
    if (truncatedCollectionQuery) {
      parts.push(t('toolbar.keywordFilterActive', { query: truncatedCollectionQuery }));
    }
    if (normalizedSelectedType !== 'all') {
      parts.push(t('search.empty.filterType', { type: t(`search.typeFilter.${normalizedSelectedType}`) }));
    }
    if (selectedDateRange) {
      parts.push(t('toolbar.dateFilterActive'));
    }
    return parts;
  }, [
    normalizedSelectedType,
    selectedDateRange,
    t,
    truncatedCollectionQuery,
  ]);
  const hasCollectionFilterSummary = collectionFilterSummaryParts.length > 0;
  const hasCollectionFilter = effectiveSelectedCollectionTags.length > 0
    || normalizedSearchQuery.length > 0
    || normalizedSelectedType !== 'all'
    || Boolean(selectedDateRange);
  const collectionTagPreviewLimit = getCardTagPreviewLimit('collection', {
    isMiniMode,
    isListMode: true,
  });

  const setCollectionCardRef = useCallback((id, node) => {
    if (!id) return;
    if (node) {
      collectionCardRefsRef.current.set(id, node);
      return;
    }
    collectionCardRefsRef.current.delete(id);
  }, []);

  const toggleRailTag = useCallback((tag) => {
    const normalized = normalizeTag(tag);
    if (!normalized) return;
    setSelectedCollectionTags((current) => {
      if (current.includes(normalized)) {
        return current.filter((candidate) => candidate !== normalized);
      }
      return [...current, normalized];
    });
  }, []);

  const shouldShowCollectionMetaRow = isBackendBusy
    || hasCollectionFilterSummary
    || Boolean(tagEditorFeedback)
    || Boolean(backendStateError);
  const canLoadMore = !isBackendBusy && allFavoriteItems.length > collectionItems.length;

  const handleLoadMore = useCallback(() => {
    if (!canLoadMore) return;
    setBackendLimit((current) => current + COLLECTION_QUERY_PAGE_SIZE);
  }, [canLoadMore]);

  const handleCollectionGridScroll = useCallback((event) => {
    if (!canLoadMore) return;
    const target = event.currentTarget;
    const remaining = target.scrollHeight - (target.scrollTop + target.clientHeight);
    if (remaining > 120) return;
    handleLoadMore();
  }, [canLoadMore, handleLoadMore]);

  const handleCollectionTagRailWheel = useCallback((event) => {
    const target = event.currentTarget;
    if (!target) return;

    const canScrollHorizontally = target.scrollWidth > target.clientWidth + 4;
    if (!canScrollHorizontally) return;

    const delta = Math.abs(event.deltaX) > 0.5 ? event.deltaX : event.deltaY;
    if (Math.abs(delta) < 0.5) return;

    target.scrollLeft += delta;
    event.preventDefault();
  }, []);

  const collectionDragEnabled = collectionItems.length > 1 && shouldUseDndLayout;

  const handleCollectionDragEnd = useCallback((event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = backendItems.findIndex((item) => item.id === active.id);
    const newIndex = backendItems.findIndex((item) => item.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;

    const nextOrderedItems = moveItemInArray(backendItems, oldIndex, newIndex);
    const seq = ++reorderSeqRef.current;
    setBackendItems(nextOrderedItems);
    const orderedIds = nextOrderedItems
      .filter((item) => item.is_favorite !== false)
      .map((item) => item.id);
    reorderCollectionFavoriteItems(orderedIds).catch(async (error) => {
      console.error('[CollectionBoard] persist favorite order failed:', error);
      if (!isMountedRef.current || seq !== reorderSeqRef.current) return;
      try {
        const latest = await getCollectionFavoriteItems();
        if (!isMountedRef.current || seq !== reorderSeqRef.current) return;
        setBackendItems(Array.isArray(latest) ? latest : []);
      } catch (refreshError) {
        console.error('[CollectionBoard] refresh favorite items after reorder failed:', refreshError);
      }
    });
  }, [backendItems]);

  const handleRetryCollectionLoad = useCallback(() => {
    setBackendError('');
    setBackendFilterError('');
    setCollectionRefreshNonce((current) => current + 1);
  }, []);

  const handleOpenTagEditor = useCallback(() => {
    if (!activeItem) {
      setTagEditorFeedback(t('collection.pickCardFirst'));
      return;
    }
    setTagEditorFeedback('');
    setShowTagEditor(true);
  }, [activeItem, t]);

  const closeTagEditor = useCallback(() => {
    setShowTagEditor(false);
    setDraftTag('');
    setTagEditorBusy(false);
    setTagEditorFeedback('');
  }, []);

  const submitTag = useCallback(async () => {
    const normalized = normalizeTag(draftTag);
    if (!normalized || !activeItem || tagEditorBusy) return;
    const existingTags = getUserTags(activeItem);
    if (existingTags.includes(normalized)) {
      setTagEditorFeedback(t('multiSelect.addTagNoChanges'));
      return;
    }
    setTagEditorBusy(true);
    try {
      await onAddTagToItem?.(activeItem, normalized);
      setSelectedCollectionTags((current) => (
        current.includes(normalized) ? current : [...current, normalized]
      ));
      closeTagEditor();
    } catch (error) {
      const message = typeof error === 'string' ? error : String(error?.message || error || '');
      setTagEditorFeedback(t('multiSelect.addTagFailed', { error: message || 'Unknown error' }));
      setTagEditorBusy(false);
    }
  }, [activeItem, closeTagEditor, draftTag, onAddTagToItem, t, tagEditorBusy]);

  const handleTagInputKeyDown = useCallback((event) => {
    if (event.isComposing || event.nativeEvent?.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeTagEditor();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      void submitTag();
    }
  }, [closeTagEditor, submitTag]);

  const patchCollectionItem = useCallback((targetId, patch) => {
    if (!targetId) return;
    setBackendItems((current) => current.map((candidate) => (
      candidate.id === targetId ? { ...candidate, ...patch } : candidate
    )));
  }, []);

  const handleToggleFavorite = useCallback(async (item) => {
    if (!item?.id) return item?.is_favorite;
    const currentIndex = backendItems.findIndex((candidate) => candidate.id === item.id);
    let nextFavoriteState = !item.is_favorite;
    try {
      const result = await onToggleFavorite?.(item);
      if (typeof result === 'boolean') {
        nextFavoriteState = result;
      }
      if (!nextFavoriteState) {
        // Retain unfavorited card in-place during this collection session so user can undo immediately.
        sessionUnfavoritedMapRef.current.set(item.id, {
          item: { ...item, is_favorite: false },
          index: currentIndex >= 0 ? currentIndex : 0,
        });
      } else {
        sessionUnfavoritedMapRef.current.delete(item.id);
      }
      patchCollectionItem(item.id, { is_favorite: nextFavoriteState });
      return nextFavoriteState;
    } catch (error) {
      console.error('[CollectionBoard] toggle favorite failed:', error);
      return item.is_favorite;
    }
  }, [backendItems, onToggleFavorite, patchCollectionItem]);

  const handleSetCardBackground = useCallback(async (item, backgroundId) => {
    if (!item?.id) return;
    const metadata = withCardBackgroundInMetadata(item.metadata, backgroundId);
    const updatedAt = Math.floor(Date.now() / 1000);
    try {
      await onSetCardBackground?.(item, backgroundId);
      patchCollectionItem(item.id, {
        metadata,
        updated_at: updatedAt,
      });
    } catch (error) {
      console.error('[CollectionBoard] set card background failed:', error);
    }
  }, [onSetCardBackground, patchCollectionItem]);

  const handleBackgroundSelect = useCallback((item, backgroundId) => {
    if (!item) return;
    setOpenColorPickerItemId(null);
    void handleSetCardBackground(item, backgroundId);
  }, [handleSetCardBackground]);

  const handleToggleColorPicker = useCallback((itemId) => {
    setOpenColorPickerItemId((current) => (current === itemId ? null : itemId));
  }, []);

  const handleCopyTranslation = useCallback(async (text) => {
    if (!text) return false;
    if (onCopyPlainText) {
      const ok = await onCopyPlainText(text, 'collection');
      return ok !== false;
    }
    const ok = await useAppStore.getState().handleCopyPlainText(text, 'collection');
    return ok !== false;
  }, [onCopyPlainText]);

  const handleOpenContextMenuFromKeyboard = useCallback((item, index, keyboardEvent) => {
    if (!item || !onOpenContextMenu) return;
    const rect = keyboardEvent.currentTarget?.getBoundingClientRect?.();
    const clientX = rect ? Math.round(rect.left + Math.min(rect.width - 12, 28)) : 0;
    const clientY = rect ? Math.round(rect.top + Math.min(rect.height - 12, 28)) : 0;
    onOpenContextMenu(item, index, {
      preventDefault: () => keyboardEvent.preventDefault(),
      stopPropagation: () => keyboardEvent.stopPropagation(),
      clientX,
      clientY,
    }, 'collection');
  }, [onOpenContextMenu]);

  const clearCollectionSortLongPressTimer = useCallback(() => {
    if (collectionSortLongPressTimerRef.current) {
      clearTimeout(collectionSortLongPressTimerRef.current);
      collectionSortLongPressTimerRef.current = null;
    }
  }, []);

  const clearCollectionCardClickTimer = useCallback(() => {
    if (collectionCardClickTimerRef.current) {
      clearTimeout(collectionCardClickTimerRef.current);
      collectionCardClickTimerRef.current = null;
    }
  }, []);

  const showCollectionSortEntryToast = useCallback(() => {
    setShowSortEntryToast(true);
    if (collectionSortEntryToastTimerRef.current) {
      clearTimeout(collectionSortEntryToastTimerRef.current);
    }
    collectionSortEntryToastTimerRef.current = setTimeout(() => {
      setShowSortEntryToast(false);
      collectionSortEntryToastTimerRef.current = null;
    }, 1300);
  }, []);

  const handleCollectionCardPointerUp = useCallback(() => {
    clearCollectionSortLongPressTimer();
    collectionSortLongPressPointerRef.current.pointerId = null;
  }, [clearCollectionSortLongPressTimer]);

  const handleCollectionCardPointerMove = useCallback((event) => {
    if (!collectionSortLongPressTimerRef.current) return;
    const state = collectionSortLongPressPointerRef.current;
    if (state.pointerId != null && event.pointerId !== state.pointerId) return;
    const dx = Math.abs((event.clientX || 0) - state.x);
    const dy = Math.abs((event.clientY || 0) - state.y);
    if (dx > SORT_MODE_LONG_PRESS_MOVE_PX || dy > SORT_MODE_LONG_PRESS_MOVE_PX) {
      clearCollectionSortLongPressTimer();
    }
  }, [clearCollectionSortLongPressTimer]);

  const handleCollectionCardPointerDown = useCallback((item, event) => {
    if (!item?.id) return;
    if (isMiniMode || isCollectionSortMode) return;
    if (event.button !== 0) return;
    if (shouldIgnoreLongPressTarget(event.target, event.currentTarget)) {
      return;
    }

    clearCollectionSortLongPressTimer();
    collectionSortLongPressPointerRef.current = {
      pointerId: event.pointerId ?? null,
      x: event.clientX || 0,
      y: event.clientY || 0,
    };
    collectionSortLongPressTimerRef.current = setTimeout(() => {
      collectionSortLongPressTimerRef.current = null;
      suppressNextCardClickRef.current = true;
      setActiveItemId(item.id);
      setOpenColorPickerItemId(null);
      const pointerState = collectionSortLongPressPointerRef.current;
      const card = collectionCardRefsRef.current.get(item.id);
      if (card) {
        const rect = card.getBoundingClientRect();
        const gridRect = collectionGridRef.current?.getBoundingClientRect?.();
        const offsetYRatio = rect.height > 0
          ? Math.min(1, Math.max(0, (pointerState.y - rect.top) / rect.height))
          : 0.5;
        collectionSortAnchorRef.current = {
          itemId: item.id,
          pointerClientY: pointerState.y,
          offsetYRatio,
          pointerYInGrid: gridRect ? (pointerState.y - gridRect.top) : null,
        };
      } else {
        collectionSortAnchorRef.current = null;
      }
      setCollectionSortAnchorItemId(item.id);
      setCollectionSortMode(true);
      showCollectionSortEntryToast();
    }, SORT_MODE_LONG_PRESS_MS);
  }, [
    clearCollectionSortLongPressTimer,
    isCollectionSortMode,
    isMiniMode,
    showCollectionSortEntryToast,
  ]);

  const handleFinishCollectionSortMode = useCallback(() => {
    setCollectionSortMode(false);
    setCollectionSortAnchorItemId(null);
    setShowSortEntryToast(false);
    clearCollectionSortLongPressTimer();
    collectionSortLongPressPointerRef.current.pointerId = null;
    collectionSortAnchorRef.current = null;
  }, [clearCollectionSortLongPressTimer]);

  const triggerCollectionDoubleClickAction = useCallback((item) => {
    if (!item?.id || isCollectionSortMode) return;
    const now = Date.now();
    if (
      lastCollectionDoubleClickRef.current.itemId === item.id
      && now - lastCollectionDoubleClickRef.current.timestamp <= 350
    ) {
      return;
    }
    lastCollectionDoubleClickRef.current = { itemId: item.id, timestamp: now };
    onCopyAndAutoPaste?.(item, 'collection', { bypassInternalSourceProtection: true });
  }, [isCollectionSortMode, onCopyAndAutoPaste]);

  const handleCollectionCardClick = useCallback((item, event) => {
    if (suppressNextCardClickRef.current) {
      suppressNextCardClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    clearCollectionCardClickTimer();
    setActiveItemId(item.id);
    setOpenColorPickerItemId(null);
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      onToggleSelectItem?.(item.id);
      return;
    }
    if (selectedItemIds.length > 0) {
      event.preventDefault();
      onToggleSelectItem?.(item.id);
      return;
    }
    if (isCollectionSortMode) {
      return;
    }

    const now = Date.now();
    const isIgnored = shouldIgnoreCardDoubleClickTarget(event.target, event.currentTarget);
    const isFallbackDoubleClick = (
      !isIgnored
      && lastCollectionCardClickRef.current.itemId === item.id
      && now - lastCollectionCardClickRef.current.timestamp <= 450
    );
    if (isFallbackDoubleClick) {
      event.preventDefault();
      lastCollectionCardClickRef.current = { itemId: null, timestamp: 0 };
      clearCollectionSortLongPressTimer();
      window.getSelection()?.removeAllRanges();
      triggerCollectionDoubleClickAction(item);
      return;
    }

    lastCollectionCardClickRef.current = { itemId: item.id, timestamp: now };
    collectionCardClickTimerRef.current = setTimeout(() => {
      collectionCardClickTimerRef.current = null;
      onOpenPreview?.(item);
    }, PREVIEW_CLICK_DELAY_MS);
  }, [
    clearCollectionCardClickTimer,
    clearCollectionSortLongPressTimer,
    isCollectionSortMode,
    onOpenPreview,
    onToggleSelectItem,
    selectedItemIds.length,
    triggerCollectionDoubleClickAction,
  ]);

  const handleCollectionCardDoubleClick = useCallback((item, event) => {
    if (!item?.id) return;
    if (shouldIgnoreCardDoubleClickTarget(event.target, event.currentTarget)) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    clearCollectionSortLongPressTimer();
    clearCollectionCardClickTimer();
    lastCollectionCardClickRef.current = { itemId: null, timestamp: 0 };
    collectionSortLongPressPointerRef.current.pointerId = null;
    setActiveItemId(item.id);
    setOpenColorPickerItemId(null);
    window.getSelection()?.removeAllRanges();

    triggerCollectionDoubleClickAction(item);
  }, [
    clearCollectionSortLongPressTimer,
    clearCollectionCardClickTimer,
    triggerCollectionDoubleClickAction,
  ]);

  const handleCollectionCardContextMenu = useCallback((item, index, event) => {
    clearCollectionSortLongPressTimer();
    clearCollectionCardClickTimer();
    collectionSortLongPressPointerRef.current.pointerId = null;
    setActiveItemId(item.id);
    if (selectedItemIds.length > 0 && !selectedItemIdSet.has(item.id)) {
      onSetSelectedItemIds?.([item.id]);
    }
    onOpenContextMenu?.(item, index, event, 'collection');
  }, [
    clearCollectionSortLongPressTimer,
    clearCollectionCardClickTimer,
    onOpenContextMenu,
    onSetSelectedItemIds,
    selectedItemIds.length,
    selectedItemIdSet,
  ]);

  const handleCollectionCardKeyDown = useCallback((item, index, event) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      clearCollectionCardClickTimer();
      setActiveItemId(item.id);
      setOpenColorPickerItemId(null);
      if (event.shiftKey) {
        onOpenPreview?.(item);
        return;
      }
      if (isCollectionSortMode) {
        return;
      }
      if (item.type_ === 'image' || item.type_ === 'file') {
        onCopy?.(item, 'collection');
        return;
      }
      onCopyAndAutoPaste?.(item, 'collection');
      return;
    }
    if (event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      clearCollectionCardClickTimer();
      setActiveItemId(item.id);
      setOpenColorPickerItemId(null);
      onOpenPreview?.(item);
      return;
    }
    if (event.key === 'F2') {
      event.preventDefault();
      event.stopPropagation();
      const rect = event.currentTarget?.getBoundingClientRect?.();
      const anchorPosition = rect ? {
        top: rect.top,
        left: rect.left,
        bottom: rect.bottom,
        right: rect.right,
        width: rect.width,
        height: rect.height,
      } : null;
      onOpenQuickNote?.(item, anchorPosition);
      return;
    }
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      event.stopPropagation();
      handleOpenContextMenuFromKeyboard(item, index, event);
    }
  }, [
    clearCollectionCardClickTimer,
    handleOpenContextMenuFromKeyboard,
    isCollectionSortMode,
    onCopy,
    onCopyAndAutoPaste,
    onOpenPreview,
    onOpenQuickNote,
  ]);

  useEffect(() => () => {
    clearCollectionSortLongPressTimer();
  }, [clearCollectionSortLongPressTimer]);

  useEffect(() => () => {
    clearCollectionCardClickTimer();
  }, [clearCollectionCardClickTimer]);

  useEffect(() => () => {
    if (collectionSortEntryToastTimerRef.current) {
      clearTimeout(collectionSortEntryToastTimerRef.current);
      collectionSortEntryToastTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isCollectionSortMode) return undefined;
    const handleEscape = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      handleFinishCollectionSortMode();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [handleFinishCollectionSortMode, isCollectionSortMode]);

  useLayoutEffect(() => {
    if (!isCollectionSortMode) return;
    const anchor = collectionSortAnchorRef.current;
    if (!anchor) return;

    let rafId = 0;
    let attemptCount = 0;
    const maxAttempts = 60;
    const applyAnchorCompensation = () => {
      const grid = collectionGridRef.current;
      const card = collectionCardRefsRef.current.get(anchor.itemId);
      if (!grid || !card) {
        collectionSortAnchorRef.current = null;
        return;
      }

      const gridRect = grid.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const ratioY = Math.min(1, Math.max(0, anchor.offsetYRatio ?? 0.5));
      const desiredY = anchor.pointerYInGrid != null
        ? gridRect.top + anchor.pointerYInGrid
        : anchor.pointerClientY;
      const currentY = cardRect.top + (cardRect.height * ratioY);
      const deltaY = currentY - desiredY;

      if (Math.abs(deltaY) > 0.5) {
        const prevScrollTop = grid.scrollTop;
        grid.scrollTop += deltaY;
        const reachedBoundary = Math.abs(grid.scrollTop - prevScrollTop) < 0.5;
        if (reachedBoundary) {
          collectionSortAnchorRef.current = null;
          return;
        }
      }

      const pointerYInGrid = desiredY - gridRect.top;
      const cardTopInGrid = cardRect.top - gridRect.top;
      const cardBottomInGrid = cardRect.bottom - gridRect.top;
      const verticalSearchHit = pointerYInGrid >= cardTopInGrid - 14 && pointerYInGrid <= cardBottomInGrid + 14;

      attemptCount += 1;
      if (attemptCount < maxAttempts && (!verticalSearchHit || Math.abs(deltaY) > 0.35)) {
        rafId = requestAnimationFrame(applyAnchorCompensation);
        return;
      }
      collectionSortAnchorRef.current = null;
    };

    rafId = requestAnimationFrame(applyAnchorCompensation);

    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [isCollectionSortMode]);

  const rowGap = isMiniMode ? 2 : 4;

  const renderCardElement = useCallback((item, index) => {
    const isSelected = selectedItemIdSet.has(item.id);
    const selectionClassName = isSelected
      ? (selectedItemIds.length > 1 ? 'multi-selected' : 'selected')
      : '';
    return (
      <CollectionCard
        item={item}
        index={index}
        isMiniMode={isMiniMode}
        timeTick={timeTick}
        isActive={activeItemId === item.id}
        isSelected={isSelected}
        selectionClassName={selectionClassName}
        isSortMode={isCollectionSortMode}
        isSortAnchor={collectionSortAnchorItemId === item.id}
        isColorPickerOpen={openColorPickerItemId === item.id}
        selectedCollectionTagSet={selectedCollectionTagSet}
        collectionTagPreviewLimit={collectionTagPreviewLimit}
        registerCardRef={setCollectionCardRef}
        colorPickerRef={colorPickerRef}
        onCardClick={handleCollectionCardClick}
        onCardDoubleClick={handleCollectionCardDoubleClick}
        onCardContextMenu={handleCollectionCardContextMenu}
        onCardKeyDown={handleCollectionCardKeyDown}
        onCardPointerDown={handleCollectionCardPointerDown}
        onCardPointerMove={handleCollectionCardPointerMove}
        onCardPointerUp={handleCollectionCardPointerUp}
        onToggleFavorite={handleToggleFavorite}
        onToggleColorPicker={handleToggleColorPicker}
        onBackgroundSelect={handleBackgroundSelect}
        onToggleRailTag={toggleRailTag}
        onOpenQuickNote={onOpenQuickNote}
        onCopyTranslation={handleCopyTranslation}
      />
    );
  }, [
    selectedItemIdSet,
    selectedItemIds.length,
    isMiniMode,
    timeTick,
    activeItemId,
    isCollectionSortMode,
    collectionSortAnchorItemId,
    openColorPickerItemId,
    selectedCollectionTagSet,
    collectionTagPreviewLimit,
    setCollectionCardRef,
    handleCollectionCardClick,
    handleCollectionCardDoubleClick,
    handleCollectionCardContextMenu,
    handleCollectionCardKeyDown,
    handleCollectionCardPointerDown,
    handleCollectionCardPointerMove,
    handleCollectionCardPointerUp,
    handleToggleFavorite,
    handleToggleColorPicker,
    handleBackgroundSelect,
    toggleRailTag,
    onOpenQuickNote,
    handleCopyTranslation,
  ]);

  const computeCollectionItemKey = useCallback(
    (index) => collectionItems[index]?.id ?? index,
    [collectionItems],
  );

  const renderVirtualCollectionItem = useCallback((index) => {
    const item = collectionItems[index];
    if (!item) return null;
    return (
      <div className="collection-grid-item" style={{ paddingBottom: `${rowGap}px` }}>
        {renderCardElement(item, index)}
      </div>
    );
  }, [collectionItems, rowGap, renderCardElement]);

  const collectionVirtuosoComponents = useMemo(() => ({
    Scroller: CollectionVirtuosoScroller,
  }), []);

  const handleCollectionScrollerRef = useCallback((el) => {
    collectionGridRef.current = el;
  }, []);

  return (
    <section
      className={`collection-board ${isMiniMode ? 'mini-list-only' : ''}`.trim()}
      onClick={(event) => {
        event.stopPropagation();
        if (
          selectedItemIds.length > 0
          && !(event.target instanceof Element && event.target.closest('.collection-card, .collection-tag-rail-wrap'))
        ) {
          onClearSelection?.();
        }
      }}
    >
      {!isMiniMode && (
        <div className="collection-tag-rail-wrap">
          <div className="collection-toolbar-row">
            <div
              className="collection-tag-rail"
              role="toolbar"
              aria-label={t('collection.title')}
              onWheel={handleCollectionTagRailWheel}
            >
              <div className="collection-tag-search" onClick={(event) => event.stopPropagation()}>
                <Search size={12} />
                <input
                  type="text"
                  value={collectionTagQuery}
                  onChange={(event) => setCollectionTagQuery(event.target.value)}
                  placeholder={t('collection.searchTagsPlaceholder')}
                  aria-label={t('collection.searchTagsPlaceholder')}
                />
                {collectionTagQuery && (
                  <button
                    type="button"
                    className="collection-tag-search-clear"
                    onClick={() => setCollectionTagQuery('')}
                    title={t('toolbar.clearFilter')}
                    aria-label={t('toolbar.clearFilter')}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
              <button
                type="button"
                className={`collection-tag-chip ${selectedCollectionTags.length === 0 ? 'active' : ''}`}
                onClick={() => setSelectedCollectionTags([])}
                title={selectedCollectionTags.length > 0 ? t('collection.clearTagFilter') : undefined}
              >
                {t('collection.allTags')}
                <span className="collection-tag-chip-count">{allCollectionTags.length}</span>
              </button>
              {visibleCollectionTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`collection-tag-chip ${selectedCollectionTagSet.has(tag) ? 'active' : ''}`}
                  onClick={() => toggleRailTag(tag)}
                >
                  {tag}
                  <span className="collection-tag-chip-count">{collectionTagCounts.get(tag) || 0}</span>
                </button>
              ))}
              <button
                type="button"
                className="collection-tag-chip add"
                onClick={handleOpenTagEditor}
                title={t('item.addTag')}
                aria-label={t('item.addTag')}
              >
                <Plus size={12} />
              </button>
              {showTagEditor && (
                <div className="collection-tag-editor" onClick={(event) => event.stopPropagation()}>
                  <input
                    type="text"
                    value={draftTag}
                    onChange={(event) => setDraftTag(event.target.value)}
                    onKeyDown={handleTagInputKeyDown}
                    placeholder={t('collection.addTagPlaceholder')}
                    autoFocus
                  />
                  <button
                    type="button"
                    className="confirm"
                    onClick={() => void submitTag()}
                    disabled={tagEditorBusy || !normalizeTag(draftTag)}
                    title={t('collection.confirmAddTag')}
                    aria-label={t('collection.confirmAddTag')}
                  >
                    <Check size={12} />
                  </button>
                  <button
                    type="button"
                    className="cancel"
                    onClick={closeTagEditor}
                    title={t('collection.cancelAddTag')}
                    aria-label={t('collection.cancelAddTag')}
                  >
                    <X size={12} />
                  </button>
                </div>
              )}
            </div>
          </div>
          {isCollectionSortMode && (
            <div className="collection-sort-banner" role="status" aria-live="polite">
              <span className="collection-sort-banner-text">{t('collection.sortModeHint')}</span>
              <span className="collection-sort-banner-key">Esc</span>
              <button
                type="button"
                className="collection-sort-toggle active"
                onClick={handleFinishCollectionSortMode}
                title={t('collection.finishSortMode')}
                aria-label={t('collection.finishSortMode')}
                aria-pressed
              >
                <ArrowUpDown size={12} />
                <span>{t('collection.finishSortMode')}</span>
              </button>
            </div>
          )}
          {shouldShowCollectionMetaRow && (
            <PanelSummaryRow className="collection-tag-rail-meta">
              {isBackendBusy && (
                <PanelSummaryBadge className="is-busy panel-summary-item--status">{t('search.searching')}</PanelSummaryBadge>
              )}
              {hasCollectionFilterSummary && (
                <PanelSummaryText className="collection-filter-summary panel-summary-item--primary">
                  {collectionFilterSummaryParts.join(' · ')}
                </PanelSummaryText>
              )}
              {tagEditorFeedback && (
                <PanelSummaryFeedback className="collection-tag-feedback panel-summary-item--feedback">{tagEditorFeedback}</PanelSummaryFeedback>
              )}
              {backendStateError && (
                <PanelSummaryFeedback className="collection-tag-feedback panel-summary-item--feedback" title={backendStateError}>
                  {t('collection.queryFailed')}
                </PanelSummaryFeedback>
              )}
            </PanelSummaryRow>
          )}
        </div>
      )}

      {isBackendBusy && collectionItems.length === 0 ? (
        <div className="collection-loading state-panel state-panel--loading panel-state-stack" role="status" aria-live="polite">
          <div className="loading-spinner"></div>
          <div className="loading-text state-panel__text panel-state-text">{t('search.searching')}</div>
        </div>
      ) : backendStateError && collectionItems.length === 0 ? (
        <div className="collection-empty error state-panel state-panel--error panel-state-stack" role="status" aria-live="polite">
          <div className="collection-empty-title state-panel__title panel-state-title">{t('collection.queryFailed')}</div>
          <div className="collection-empty-hint state-panel__hint panel-state-text">{backendStateError}</div>
          <button
            type="button"
            className="collection-retry-btn state-retry-btn panel-state-action-btn"
            onClick={handleRetryCollectionLoad}
          >
            {t('collection.retryLoad')}
          </button>
        </div>
      ) : collectionItems.length === 0 && !hasCollectionFilter ? (
        <div className="collection-empty state-panel panel-state-stack" role="status" aria-live="polite">
          <div className="collection-empty-title state-panel__title panel-state-title">{t('collection.emptyTitle')}</div>
          <div className="collection-empty-hint state-panel__hint panel-state-text">{t('collection.emptyHint')}</div>
        </div>
      ) : collectionItems.length === 0 ? (
        <div className="collection-empty state-panel panel-state-stack" role="status" aria-live="polite">
          <div className="collection-empty-title state-panel__title panel-state-title">
            {selectedCollectionTags.length > 0 ? t('collection.noTagMatch') : t('search.noResults')}
          </div>
          <div className="collection-empty-hint state-panel__hint panel-state-text">{t('collection.emptyHint')}</div>
          <button
            type="button"
            className="collection-retry-btn state-retry-btn panel-state-action-btn"
            onClick={() => {
              setSelectedCollectionTags([]);
              setCollectionTagQuery('');
              onResetFilters?.();
            }}
          >
            {t('toolbar.clearFilter')}
          </button>
        </div>
      ) : shouldUseDndLayout ? (
        <div
          ref={collectionGridRef}
          className="collection-grid list-mode"
          onScroll={handleCollectionGridScroll}
        >
          <Suspense fallback={null}>
            <CollectionSortableGrid
              items={collectionItems}
              itemIds={collectionItemIds}
              dragEnabled={collectionDragEnabled}
              onDragEnd={handleCollectionDragEnd}
              renderCard={renderCardElement}
            />
          </Suspense>
          {isBackendBusy && (
            <div className="collection-load-more-hint">{t('collection.loadingMore')}</div>
          )}
        </div>
      ) : (
        <div className="collection-virtuoso-host">
          <Virtuoso
            ref={virtuosoRef}
            className="collection-virtuoso"
            scrollerRef={handleCollectionScrollerRef}
            components={collectionVirtuosoComponents}
            totalCount={collectionItems.length}
            initialItemCount={Math.min(collectionItems.length, 12)}
            computeItemKey={computeCollectionItemKey}
            itemContent={renderVirtualCollectionItem}
            endReached={handleLoadMore}
            increaseViewportBy={VIRTUOSO_INCREASE_VIEWPORT}
          />
          {isBackendBusy && (
            <div className="collection-load-more-hint">{t('collection.loadingMore')}</div>
          )}
        </div>
      )}
      {showSortEntryToast && (
        <div className="collection-entry-toast" role="status" aria-live="polite">
          {t('collection.releaseThenDragHint')}
        </div>
      )}
    </section>
  );
}

export default memo(CollectionBoard);
