import { useRef, useEffect, useMemo, useCallback, useState, forwardRef, lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUp } from 'lucide-react';
import { Virtuoso } from 'react-virtuoso';
import useAppStore from '../../store/useAppStore';
import SearchBar from '../SearchBar';
import HistoryVirtualRow from './HistoryVirtualRow';
import HistoryEmptyState from './HistoryEmptyState';
import HistoryCleanupFooter from './HistoryCleanupFooter';
import QuickTagPopover from '../shared/QuickTagPopover';
import QuickNotePopover from '../shared/QuickNotePopover';
import MultiSelectBar from './MultiSelectBar';
import useHistoryEmptyDiagnostic from './hooks/useHistoryEmptyDiagnostic';
import useHistoryBatchActions from './hooks/useHistoryBatchActions';
import useHistoryContextMenu from './hooks/useHistoryContextMenu';
import useHistoryContextMenuActions from './hooks/useHistoryContextMenuActions';
import useHistoryBackendSearch from './hooks/useHistoryBackendSearch';
import useHistoryQuickAdd from './hooks/useHistoryQuickAdd';
import useHistoryCompareActions from './hooks/useHistoryCompareActions';
import useHistoryKeyboardNavigation from './hooks/useHistoryKeyboardNavigation';
import useHistoryRowInteractions from './hooks/useHistoryRowInteractions';
import { openItemPreview } from '../../utils/previewInteractionPolicy';
import { detectClientPlatform } from '../../store/modules/platformSupport';
import { createSearchExplainCache, tokenizeSearchQuery } from '../../utils/searchExplain.js';

const CollectionBoard = lazy(() => import('../CollectionBoard'));
const HistoryContextMenu = lazy(() => import('./HistoryContextMenu'));

const VirtuosoScroller = forwardRef(
  /** @param {any} props @param {any} ref */
  function VirtuosoScroller(props, ref) {
    const { className = '', ...rest } = props;
    return <div ref={ref} className={`history-stream-scroller ${className}`.trim()} {...rest} />;
  },
);

const SUPPORTS_NATIVE_EXTERNAL_DRAG = ['windows', 'macos'].includes(detectClientPlatform());
const VIRTUOSO_INCREASE_VIEWPORT = { top: 200, bottom: 400 };
const EMPTY_COLLECTION_ITEMS = [];
const IDLE_COLLECTION_FILTER_STATUS = { busy: false, error: '' };

const buildDayBoundaries = (nowMs) => {
  const now = new Date(typeof nowMs === 'number' ? nowMs : Date.now());
  now.setHours(0, 0, 0, 0);
  const startToday = Math.floor(now.getTime() / 1000);
  const startYesterday = startToday - 86400;
  const startLast7 = startToday - (86400 * 6);
  return { startToday, startYesterday, startLast7 };
};

const getHistoryGroupKey = (timestampSec, boundaries) => {
  const ts = Number(timestampSec || 0);
  if (ts >= boundaries.startToday) return 'today';
  if (ts >= boundaries.startYesterday) return 'yesterday';
  if (ts >= boundaries.startLast7) return 'last7';
  return 'older';
};

function HistoryStream({ style }) {
  const { t, i18n } = useTranslation();
  const selectionAnchorIndexRef = useRef(-1);
  const hasTopTrackerInitRef = useRef(false);
  const prevTopItemIdRef = useRef(null);
  const virtuosoRef = useRef(null);
  const [searchExplainCache] = useState(() => createSearchExplainCache(240));

  const items = useAppStore((s) => s.items);
  const loading = useAppStore((s) => s.loading);
  const loadingMore = useAppStore((s) => s.loadingMore);
  const historyLoadStopReason = useAppStore((s) => s.historyLoadStopReason);
  const searchQuery = useAppStore((s) => s.searchQuery);
  const collectionSearchQuery = useAppStore((s) => s.collectionSearchQuery);
  const debouncedSearchQuery = useAppStore((s) => s.debouncedSearchQuery);
  const setDebouncedSearchQuery = useAppStore((s) => s.setDebouncedSearchQuery);
  const historyRecentSearches = useAppStore((s) => s.historyRecentSearches);
  const collectionRecentSearches = useAppStore((s) => s.collectionRecentSearches);
  const selectedType = useAppStore((s) => s.selectedType);
  const selectedTags = useAppStore((s) => s.selectedTags);
  const showFavoritesOnly = useAppStore((s) => s.showFavoritesOnly);
  const isMiniMode = useAppStore((s) => s.isMiniMode);
  const previewItemId = useAppStore((s) => s.previewItem?.id ?? null);
  const panelMode = useAppStore((s) => s.panelMode);
  const selectedItemIds = useAppStore((s) => s.selectedItemIds);
  const compareCandidateIds = useAppStore((s) => s.compareCandidateIds);
  const historyTagShortcutEnabled = useAppStore((s) => s.historyTagShortcutEnabled);
  const aiEnabled = useAppStore((s) => s.aiEnabled);
  const emailRelayEnabled = useAppStore((s) => s.emailRelayEnabled);
  const autoCleanupEnabled = useAppStore((s) => s.autoCleanupEnabled);
  const cleanupMaxItems = useAppStore((s) => s.cleanupMaxItems);
  const cleanupMaxAgeDays = useAppStore((s) => s.cleanupMaxAgeDays);
  const itemsRevision = useAppStore((s) => s.itemsRevision);
  const itemsById = useAppStore((s) => s.itemsById);
  const isOrderLocked = useAppStore((s) => s.isOrderLocked);
  const toggleOrderLocked = useAppStore((s) => s.toggleOrderLocked);

  const setSearchQuery = useAppStore((s) => s.setSearchQuery);
  const setCollectionSearchQuery = useAppStore((s) => s.setCollectionSearchQuery);
  const addHistoryRecentSearch = useAppStore((s) => s.addHistoryRecentSearch);
  const removeHistoryRecentSearch = useAppStore((s) => s.removeHistoryRecentSearch);
  const clearHistoryRecentSearches = useAppStore((s) => s.clearHistoryRecentSearches);
  const addCollectionRecentSearch = useAppStore((s) => s.addCollectionRecentSearch);
  const removeCollectionRecentSearch = useAppStore((s) => s.removeCollectionRecentSearch);
  const clearCollectionRecentSearches = useAppStore((s) => s.clearCollectionRecentSearches);
  const setSelectedType = useAppStore((s) => s.setSelectedType);
  const setSelectedTags = useAppStore((s) => s.setSelectedTags);
  const setShowFavoritesOnly = useAppStore((s) => s.setShowFavoritesOnly);
  const setShowTagFilter = useAppStore((s) => s.setShowTagFilter);
  const setTagSearchQuery = useAppStore((s) => s.setTagSearchQuery);
  const showTagFilter = useAppStore((s) => s.showTagFilter);
  const tagSearchQuery = useAppStore((s) => s.tagSearchQuery);
  const setShowSettings = useAppStore((s) => s.setShowSettings);
  const toggleTagFilter = useAppStore((s) => s.toggleTagFilter);
  const setPanelMode = useAppStore((s) => s.setPanelMode);
  const handleCopyAndAutoPaste = useAppStore((s) => s.handleCopyAndAutoPaste);
  const handleCopy = useAppStore((s) => s.handleCopy);
  const handleCopyPlainText = useAppStore((s) => s.handleCopyPlainText);
  const closeRightPanel = useAppStore((s) => s.closeRightPanel);
  const loadMore = useAppStore((s) => s.loadMore);
  const loadItems = useAppStore((s) => s.loadItems);
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const handleOpenItem = useAppStore((s) => s.handleOpenItem);
  const handleRevealInFolder = useAppStore((s) => s.handleRevealInFolder);
  const openShareModal = useAppStore((s) => s.openShareModal);
  const setCardBackground = useAppStore((s) => s.setCardBackground);
  const toggleSelectItem = useAppStore((s) => s.toggleSelectItem);
  const setSelectedItemIds = useAppStore((s) => s.setSelectedItemIds);
  const clearSelection = useAppStore((s) => s.clearSelection);
  const addTagToItem = useAppStore((s) => s.addTagToItem);
  const removeTagFromItem = useAppStore((s) => s.removeTagFromItem);
  const updateItemTags = useAppStore((s) => s.updateItemTags);
  const updateItemNote = useAppStore((s) => s.updateItemNote);
  const addTagToSelectedItems = useAppStore((s) => s.addTagToSelectedItems);
  const deleteSelectedItems = useAppStore((s) => s.deleteSelectedItems);
  const copySelectedItemsMerged = useAppStore((s) => s.copySelectedItemsMerged);
  const mergeSelectedItemsToNote = useAppStore((s) => s.mergeSelectedItemsToNote);
  const rightPanelEnabled = useAppStore((s) => s.rightPanelEnabled);
  const setRightPanelEnabled = useAppStore((s) => s.setRightPanelEnabled);
  const autoPasteOnDoubleClick = useAppStore((s) => s.autoPasteOnDoubleClick);
  const deleteItem = useAppStore((s) => s.deleteItem);
  const handleTagClick = useAppStore((s) => s.handleTagClick);
  const focusedIndex = useAppStore((s) => s.focusedIndex);
  const setFocusedIndex = useAppStore((s) => s.setFocusedIndex);
  const openEditModal = useAppStore((s) => s.openEditModal);
  const openQuickInput = useAppStore((s) => s.openQuickInput);
  const startTour = useAppStore((s) => s.startTour);

  const [quickTagPopoverState, setQuickTagPopoverState] = useState(null);
  const [quickNotePopoverState, setQuickNotePopoverState] = useState(null);
  const [collectionSelectedType, setCollectionSelectedType] = useState('all');
  const [collectionFilterStatus, setCollectionFilterStatus] = useState(IDLE_COLLECTION_FILTER_STATUS);
  const [collectionVisibleItems, setCollectionVisibleItems] = useState(EMPTY_COLLECTION_ITEMS);
  const [timeTick, setTimeTick] = useState(() => Date.now());
  const [isScrolledPastTop, setIsScrolledPastTop] = useState(false);

  const isCollectionMode = showFavoritesOnly;
  const activeTopSearchQuery = isCollectionMode ? collectionSearchQuery : searchQuery;
  const activeTopRecentSearches = isCollectionMode ? collectionRecentSearches : historyRecentSearches;
  const effectiveCollectionVisibleItems = isCollectionMode ? collectionVisibleItems : EMPTY_COLLECTION_ITEMS;
  const effectiveCollectionFilterStatus = isCollectionMode ? collectionFilterStatus : IDLE_COLLECTION_FILTER_STATUS;

  const focusSearchInput = useCallback(() => {
    const input = document.getElementById('history-search-input');
    if (!(input instanceof HTMLInputElement)) return;
    input.focus();
    const length = input.value?.length ?? 0;
    input.setSelectionRange?.(length, length);
  }, []);

  useEffect(() => {
    const intervalId = setInterval(() => {
      setTimeTick(Date.now());
    }, 60 * 1000);
    return () => clearInterval(intervalId);
  }, []);

  const {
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
  } = useHistoryBackendSearch({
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
    hasQuickTagPopover: Boolean(quickTagPopoverState),
    loadMore,
  });

  const contextMenuItems = useMemo(
    () => (isCollectionMode ? effectiveCollectionVisibleItems : filteredItems),
    [isCollectionMode, effectiveCollectionVisibleItems, filteredItems],
  );

  const {
    historyRootRef,
    contextMenuRef,
    contextMenuState,
    openContextMenu,
    closeContextMenu,
    armDeleteConfirm,
  } = useHistoryContextMenu({
    filteredItems: contextMenuItems,
    selectedItemIds,
    selectionAnchorIndexRef,
    setSelectedItemIds,
    setFocusedIndex,
  });

  const handleOpenQuickTag = useCallback((targetItem, anchorPosition = null) => {
    if (!targetItem?.id) return;
    closeContextMenu();
    let computedAnchor = anchorPosition;
    if (!computedAnchor && typeof document !== 'undefined') {
      const el = document.querySelector(`[data-item-id="${targetItem.id}"]`);
      if (el) {
        const rect = el.getBoundingClientRect();
        computedAnchor = {
          top: rect.top,
          left: rect.left,
          bottom: rect.bottom,
          right: rect.right,
          width: rect.width,
          height: rect.height,
        };
      }
    }
    setQuickTagPopoverState({ item: targetItem, anchorPosition: computedAnchor });
  }, [closeContextMenu]);

  const handleOpenQuickNote = useCallback((targetItem, anchorPosition = null) => {
    if (!targetItem?.id) return;
    closeContextMenu();
    let computedAnchor = anchorPosition;
    if (!computedAnchor && typeof document !== 'undefined') {
      const el = document.querySelector(`[data-item-id="${targetItem.id}"]`);
      if (el) {
        const cardEl = el.querySelector('.compact-card') || el;
        const rect = cardEl.getBoundingClientRect();
        computedAnchor = {
          top: rect.top,
          left: rect.left,
          bottom: rect.bottom,
          right: rect.right,
          width: rect.width,
          height: rect.height,
        };
      }
    }
    setQuickNotePopoverState({ item: targetItem, anchorPosition: computedAnchor });
  }, [closeContextMenu]);

  const handleCloseQuickNote = useCallback(() => {
    setQuickNotePopoverState(null);
    focusSearchInput();
  }, [focusSearchInput]);

  const handleSaveQuickNote = useCallback(async (item, note) => {
    if (!item?.id) return;
    await updateItemNote(item, note);
  }, [updateItemNote]);

  const handleToggleFavoritesOnly = useCallback(() => {
    setShowFavoritesOnly(!showFavoritesOnly);
  }, [setShowFavoritesOnly, showFavoritesOnly]);

  const handleCardContextMenu = useCallback((item, index, event, scope = 'history') => {
    openContextMenu(item, index, event, scope);
  }, [openContextMenu]);

  const searchTerms = useMemo(() => tokenizeSearchQuery(debouncedSearchQuery), [debouncedSearchQuery]);
  const dayBoundaries = useMemo(() => buildDayBoundaries(timeTick), [timeTick]);
  const historyGrouping = useMemo(() => {
    const firstIndexByGroup = {};
    filteredItems.forEach((item, index) => {
      const timestamp = Number(item.updated_at || item.created_at || 0);
      const groupKey = getHistoryGroupKey(timestamp, dayBoundaries);
      if (firstIndexByGroup[groupKey] == null) {
        firstIndexByGroup[groupKey] = index;
      }
    });
    return { firstIndexByGroup };
  }, [filteredItems, dayBoundaries]);

  const { emptyDiagnostic, handleResetAllFilters } = useHistoryEmptyDiagnostic({
    searchTermsLength: searchTerms.length,
    backendSearchResults,
    itemsLength: items.length,
    selectedType,
    selectedTags,
    showFavoritesOnly,
    t,
    setSearchQuery,
    setSelectedType,
    setSelectedTags,
    setShowFavoritesOnly,
    setShowTagFilter,
    setTagSearchQuery,
  });

  const {
    addFromSearchButtonRef,
    addToHistoryFromSearchButtonRef,
    addFromSearchQuery,
    canAddFromSearch,
    quickAddFeedback,
    quickAddPending,
    quickAddMode,
    quickAddUndoPending,
    showQuickAddFeedback,
    focusAddFromSearchButton,
    addSearchQueryToFavorites,
    addSearchQueryToHistory,
    handleUndoAddFromSearch,
    handleAddFromSearchActionKeyDown,
  } = useHistoryQuickAdd({
    t,
    searchQuery,
    debouncedSearchQuery,
    isBackendSearchPending,
    emptyDiagnosticMode: emptyDiagnostic.mode,
    loadItems,
    setSearchQuery,
    setFocusedIndex,
    focusSearchInput,
  });

  const {
    handleMergeCopySelected,
    handleMergeToNote,
    handleContextMenuAction,
  } = useHistoryContextMenuActions({
    t,
    language: i18n?.language,
    contextMenuState,
    contextMenuItems,
    selectedItemIds,
    selectionAnchorIndexRef,
    closeContextMenu,
    armDeleteConfirm,
    clearSelection,
    setSelectedItemIds,
    setFocusedIndex,
    setPanelMode,
    deleteSelectedItems,
    copySelectedItemsMerged,
    mergeSelectedItemsToNote,
    handleCopy,
    handleCopyPlainText,
    handleCopyAndAutoPaste,
    toggleFavorite,
    handleOpenQuickTag,
    handleOpenQuickNote,
    openEditModal,
    handleOpenItem,
    handleRevealInFolder,
    openShareModal,
    deleteItem,
    showQuickAddFeedback,
  });

  const {
    showBatchTagEditor,
    batchTagEditorRef,
    batchTagSuggestionsRef,
    batchTagInput,
    batchTagPending,
    batchTagFeedback,
    batchTagActiveSuggestionIndex,
    setBatchTagActiveSuggestionIndex,
    batchAiRunningTask,
    batchAiFeedback,
    batchFlagPending,
    filteredBatchTagSuggestions,
    activeBatchTagSuggestion,
    canApplyBatchTag,
    canRunBatchAi,
    allSelectedAreFavorite,
    openBatchTagEditor,
    closeBatchTagEditor,
    applyBatchTag,
    handleBatchFavoriteToggle,
    handleBatchAiAction,
    handleBatchTagInputKeyDown,
    handleBatchTagInputChange,
  } = useHistoryBatchActions({
    itemsById,
    itemsRevision,
    filteredItems: contextMenuItems,
    selectedItemIds,
    aiEnabled,
    loadItems,
    addTagToSelectedItems,
    setBackendSearchResults: updateBackendSearchResults,
    setFocusedIndex,
    selectionAnchorIndexRef,
    t,
    i18nLanguage: i18n.language,
  });

  const topFilteredItem = filteredItems[0] || null;
  const topFilteredItemSignature = topFilteredItem
    ? `${topFilteredItem.id}:${topFilteredItem.updated_at ?? ''}`
    : null;

  useEffect(() => {
    if (!hasTopTrackerInitRef.current) {
      hasTopTrackerInitRef.current = true;
      prevTopItemIdRef.current = topFilteredItemSignature;
      return;
    }

    const previousTopItemSignature = prevTopItemIdRef.current;
    prevTopItemIdRef.current = topFilteredItemSignature;

    if (!topFilteredItemSignature || topFilteredItemSignature === previousTopItemSignature) return;
    if (selectedItemIds.length > 0) return;

    const hasSearchOrFilters =
      !!debouncedSearchQuery.trim()
      || selectedTags.length > 0
      || selectedType !== 'all'
      || showFavoritesOnly;
    if (hasSearchOrFilters) return;

    virtuosoRef.current?.scrollToIndex?.({
      index: 0,
      align: 'start',
      behavior: 'smooth',
    });
  }, [
    topFilteredItemSignature,
    selectedItemIds.length,
    debouncedSearchQuery,
    selectedTags.length,
    selectedType,
    showFavoritesOnly,
  ]);

  const {
    handleCardClick,
    handleCardDoubleClick,
    handleStartExternalDrag,
    handleStreamClick,
  } = useHistoryRowInteractions({
    filteredItems,
    selectedItemIds,
    panelMode,
    previewItemId,
    focusedIndex,
    selectionAnchorIndexRef,
    supportsNativeExternalDrag: SUPPORTS_NATIVE_EXTERNAL_DRAG,
    setSelectedItemIds,
    setFocusedIndex,
    setPanelMode,
    toggleSelectItem,
    clearSelection,
    handleCopyAndAutoPaste,
    closeRightPanel,
  });

  const { handleSearchInputKeyDown } = useHistoryKeyboardNavigation({
    filteredItems: contextMenuItems,
    bulkSelectableItems: contextMenuItems,
    focusedIndex,
    setFocusedIndex,
    isMiniMode,
    isCollectionMode,
    setPanelMode,
    handleCopy,
    handleCopyAndAutoPaste,
    selectedItemIds,
    historyTagShortcutEnabled,
    panelMode,
    setSelectedItemIds,
    toggleSelectItem,
    openBatchTagEditor,
    deleteSelectedItems,
    copySelectedItemsMerged,
    clearSelection,
    selectionAnchorIndexRef,
    historyGrouping,
    virtuosoRef,
    containerRef: historyRootRef,
    onSearchArrowDownNoResults: focusAddFromSearchButton,
    onQuickTag: handleOpenQuickTag,
    onQuickNote: handleOpenQuickNote,
    onToggleFavorites: handleToggleFavoritesOnly,
  });

  const rowGap = isMiniMode ? 2 : 4;

  const handleRangeChanged = useCallback((range) => {
    const nextStart = Number(range?.startIndex);
    if (!Number.isFinite(nextStart)) return;
    const nextPastTop = nextStart > 6;
    setIsScrolledPastTop((prev) => (prev === nextPastTop ? prev : nextPastTop));
  }, []);

  const handleJumpToLatest = useCallback(() => {
    virtuosoRef.current?.scrollToIndex?.({
      index: 0,
      align: 'start',
      behavior: 'smooth',
    });
    setFocusedIndex(0);
  }, [setFocusedIndex]);

  const selectedCount = selectedItemIds.length;
  const selectedItemIdSet = useMemo(() => new Set(selectedItemIds), [selectedItemIds]);
  const showJumpToLatest = filteredItems.length > 0 && isScrolledPastTop && selectedCount === 0;
  const shouldShowLoadGuard = !isCollectionMode
    && !loading
    && !loadingMore
    && historyLoadStopReason === 'memory-cap'
    && filteredItems.length > 0
    && activeTopSearchQuery.trim().length === 0;
  const computeItemKey = useCallback((index) => filteredItems[index]?.id ?? index, [filteredItems]);

  const HistoryListFooter = useCallback(() => {
    if (!shouldShowLoadGuard) return null;
    return (
      <div className="history-load-guard state-panel" role="status" aria-live="polite">
        <div className="history-load-guard-message">{t('search.loadGuard.message')}</div>
        <button
          type="button"
          className="history-load-guard-action"
          onClick={focusSearchInput}
        >
          {t('search.loadGuard.action')}
        </button>
      </div>
    );
  }, [focusSearchInput, shouldShowLoadGuard, t]);

  const virtuosoComponents = useMemo(() => ({
    Scroller: VirtuosoScroller,
    Footer: HistoryListFooter,
  }), [HistoryListFooter]);

  const searchTermsKey = useMemo(
    () => (searchTerms.length > 0 ? `${i18n.language}\u0001${searchTerms.join('\u0000')}` : ''),
    [i18n.language, searchTerms],
  );

  const buildRowViewModel = useCallback((index) => {
    const item = filteredItems[index];
    if (!item) return null;
    return {
      item,
      index,
      searchExplain: searchTermsKey
        ? searchExplainCache.getOrCompute(item, searchTerms, searchTermsKey, t)
        : null,
      isSelectionMode: selectedCount > 0,
      isMultiSelected: selectedItemIdSet.has(item.id),
    };
  }, [filteredItems, searchTerms, searchTermsKey, searchExplainCache, t, selectedCount, selectedItemIdSet]);

  const handleToggleMultiSelect = useCallback((item, index) => {
    if (!item?.id) return;
    toggleSelectItem(item.id);
    if (typeof index === 'number' && Number.isFinite(index)) {
      setFocusedIndex(index);
      selectionAnchorIndexRef.current = index;
    }
  }, [toggleSelectItem, setFocusedIndex]);

  const rowCommonProps = useMemo(() => ({
    rowGap,
    timeTick,
    supportsNativeExternalDrag: SUPPORTS_NATIVE_EXTERNAL_DRAG,
    onStartExternalDrag: handleStartExternalDrag,
    onToggleFavorite: toggleFavorite,
    onOpenItem: handleOpenItem,
    onRevealInFolder: handleRevealInFolder,
    onSetCardBackground: setCardBackground,
    onTagClick: handleTagClick,
    onToggleMultiSelect: handleToggleMultiSelect,
    onCardContextMenu: handleCardContextMenu,
    onOpenQuickNote: handleOpenQuickNote,
  }), [
    rowGap,
    timeTick,
    handleStartExternalDrag,
    toggleFavorite,
    handleOpenItem,
    handleRevealInFolder,
    setCardBackground,
    handleTagClick,
    handleToggleMultiSelect,
    handleCardContextMenu,
    handleOpenQuickNote,
  ]);

  const renderVirtualRow = useCallback((index) => {
    const rowViewModel = buildRowViewModel(index);
    if (!rowViewModel) return null;
    return (
      <HistoryVirtualRow
        {...rowCommonProps}
        {...rowViewModel}
        onCardClick={handleCardClick}
        onCardDoubleClick={handleCardDoubleClick}
      />
    );
  }, [buildRowViewModel, rowCommonProps, handleCardClick, handleCardDoubleClick]);

  const handleClearSelectedTags = useCallback(() => setSelectedTags([]), [setSelectedTags]);
  const handleToggleTagFilterVisible = useCallback(() => setShowTagFilter(!showTagFilter), [setShowTagFilter, showTagFilter]);
  const handleCloseTagFilter = useCallback(() => setShowTagFilter(false), [setShowTagFilter]);
  const handleOpenSettingsPanel = useCallback(() => setShowSettings(true), [setShowSettings]);
  const handleOpenCleanupSettings = useCallback((event) => {
    event.stopPropagation();
    setShowSettings(true, 'dataSecurity');
  }, [setShowSettings]);
  const handleOpenCollectionPreview = useCallback((item) => {
    if (!item) return;
    const returnViewMode = rightPanelEnabled ? 'all' : 'left';
    openItemPreview(setPanelMode, item, { returnViewMode });
  }, [setPanelMode, rightPanelEnabled]);

  const searchBarProps = useMemo(() => ({
    searchQuery: activeTopSearchQuery,
    onSearchChange: isCollectionMode ? setCollectionSearchQuery : setSearchQuery,
    recentSearches: activeTopRecentSearches,
    onApplyRecentSearch: (query) => {
      if (isCollectionMode) {
        setCollectionSearchQuery(query);
        addCollectionRecentSearch(query);
        return;
      }
      setSearchQuery(query);
      addHistoryRecentSearch(query);
    },
    onClearRecentSearches: isCollectionMode ? clearCollectionRecentSearches : clearHistoryRecentSearches,
    onRemoveRecentSearch: isCollectionMode ? removeCollectionRecentSearch : removeHistoryRecentSearch,
    selectedType: isCollectionMode ? collectionSelectedType : selectedType,
    onTypeChange: isCollectionMode ? setCollectionSelectedType : setSelectedType,
    showFavoritesOnly,
    onToggleFavorites: handleToggleFavoritesOnly,
    isMiniMode,
    selectedTags: showFavoritesOnly ? [] : selectedTags,
    onClearTags: handleClearSelectedTags,
    showTagFilter,
    onToggleTagFilter: handleToggleTagFilterVisible,
    onCloseTagFilter: handleCloseTagFilter,
    hasAvailableTags: !showFavoritesOnly && items.length > 0,
    allTags: showFavoritesOnly ? [] : allTags,
    filteredTagsList: showFavoritesOnly ? [] : filteredTagsList,
    tagSearchQuery,
    onTagSearchChange: setTagSearchQuery,
    onToggleTag: toggleTagFilter,
    onOpenSettings: handleOpenSettingsPanel,
    onSearchKeyDown: handleSearchInputKeyDown,
    resultCount: contextMenuItems.length,
    filterBusy: isCollectionMode ? effectiveCollectionFilterStatus.busy : isSearching,
    filterError: isCollectionMode ? effectiveCollectionFilterStatus.error : backendSearchError,
  }), [
    activeTopSearchQuery,
    setSearchQuery,
    setCollectionSearchQuery,
    activeTopRecentSearches,
    addHistoryRecentSearch,
    addCollectionRecentSearch,
    clearHistoryRecentSearches,
    clearCollectionRecentSearches,
    removeHistoryRecentSearch,
    removeCollectionRecentSearch,
    isCollectionMode,
    collectionSelectedType,
    selectedType,
    setSelectedType,
    showFavoritesOnly,
    handleToggleFavoritesOnly,
    isMiniMode,
    selectedTags,
    handleClearSelectedTags,
    showTagFilter,
    handleToggleTagFilterVisible,
    handleCloseTagFilter,
    items.length,
    allTags,
    filteredTagsList,
    tagSearchQuery,
    setTagSearchQuery,
    toggleTagFilter,
    handleOpenSettingsPanel,
    handleSearchInputKeyDown,
    contextMenuItems.length,
    effectiveCollectionFilterStatus.busy,
    effectiveCollectionFilterStatus.error,
    isSearching,
    backendSearchError,
  ]);

  const handleToggleBatchTagEditor = useCallback(() => {
    if (showBatchTagEditor) {
      closeBatchTagEditor();
      return;
    }
    openBatchTagEditor();
  }, [showBatchTagEditor, closeBatchTagEditor, openBatchTagEditor]);

  const handleResetCollectionFilters = useCallback(() => {
    setCollectionSearchQuery('');
    setCollectionSelectedType('all');
  }, [setCollectionSearchQuery]);

  const {
    effectiveCompareFeedback,
    canCompareSelected,
    handleCompareSelected,
  } = useHistoryCompareActions({
    t,
    selectedItemIds,
    contextMenuItems,
    itemsById,
    panelMode,
    compareCandidateIds,
    rightPanelEnabled,
    setRightPanelEnabled,
    setPanelMode,
  });

  const multiSelectBarProps = useMemo(() => ({
    selectedCount,
    showBatchTagEditor,
    onToggleBatchTagEditor: handleToggleBatchTagEditor,
    onBatchFavoriteToggle: handleBatchFavoriteToggle,
    allSelectedAreFavorite,
    onMergeCopy: handleMergeCopySelected,
    onMergeToNote: handleMergeToNote,
    canCompareSelected,
    onCompareSelected: handleCompareSelected,
    canRunBatchAi,
    onBatchAiAction: handleBatchAiAction,
    batchFlagPending,
    batchAiRunningTask,
    onDeleteSelected: deleteSelectedItems,
    onClearSelection: clearSelection,
    batchTagEditorRef,
    batchTagInput,
    onBatchTagInputChange: handleBatchTagInputChange,
    handleBatchTagInputKeyDown,
    canApplyBatchTag,
    applyBatchTag,
    activeBatchTagSuggestion,
    batchTagPending,
    closeBatchTagEditor,
    filteredBatchTagSuggestions,
    batchTagSuggestionsRef,
    batchTagActiveSuggestionIndex,
    setBatchTagActiveSuggestionIndex,
    compareFeedback: effectiveCompareFeedback,
    batchTagFeedback,
    batchAiFeedback,
  }), [
    selectedCount,
    showBatchTagEditor,
    handleToggleBatchTagEditor,
    handleBatchFavoriteToggle,
    allSelectedAreFavorite,
    handleMergeCopySelected,
    handleMergeToNote,
    canCompareSelected,
    handleCompareSelected,
    canRunBatchAi,
    handleBatchAiAction,
    batchFlagPending,
    batchAiRunningTask,
    deleteSelectedItems,
    clearSelection,
    batchTagEditorRef,
    batchTagInput,
    handleBatchTagInputChange,
    handleBatchTagInputKeyDown,
    canApplyBatchTag,
    applyBatchTag,
    activeBatchTagSuggestion,
    batchTagPending,
    closeBatchTagEditor,
    filteredBatchTagSuggestions,
    batchTagSuggestionsRef,
    batchTagActiveSuggestionIndex,
    setBatchTagActiveSuggestionIndex,
    effectiveCompareFeedback,
    batchTagFeedback,
    batchAiFeedback,
  ]);

  const handleHistoryStreamClick = useCallback(() => {
    if (contextMenuState) {
      closeContextMenu();
      return;
    }
    handleStreamClick();
  }, [contextMenuState, closeContextMenu, handleStreamClick]);

  return (
    <div
      ref={historyRootRef}
      className="history-stream"
      style={style}
      onClick={handleHistoryStreamClick}
    >
      <SearchBar {...searchBarProps} />

      {isOrderLocked && (
        <div
          className="order-locked-banner"
          onClick={toggleOrderLocked}
          role="button"
          tabIndex={0}
          title={t('titlebar.unlockOrder')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleOrderLocked();
            }
          }}
        >
          <div className="order-locked-banner-text">
            <span>{t('history.orderLockedBanner')}</span>
          </div>
          <span className="order-locked-banner-action">{t('history.unlockNow')}</span>
        </div>
      )}

      <div className="history-stream-content">
        {loading ? (
          <div className="loading-state state-panel state-panel--loading panel-state-stack">
            <div className="loading-spinner"></div>
            <div className="loading-text state-panel__text panel-state-text">{t('app.loading')}</div>
          </div>
        ) : isBackendSearchPending && !isCollectionMode && !backendSearchError ? (
          <div className="loading-state state-panel state-panel--loading panel-state-stack">
            <div className="loading-spinner"></div>
            <div className="loading-text state-panel__text panel-state-text">{t('search.searching')}</div>
          </div>
        ) : isCollectionMode ? (
          <Suspense fallback={null}>
            <CollectionBoard
              searchQuery={collectionSearchQuery}
              selectedType={collectionSelectedType}
              selectedDateRange={null}
              itemsRevision={itemsRevision}
              isMiniMode={isMiniMode}
              timeTick={timeTick}
              focusedIndex={focusedIndex}
              selectedItemIds={selectedItemIds}
              onToggleFavorite={toggleFavorite}
              onSetCardBackground={setCardBackground}
              onOpenPreview={handleOpenCollectionPreview}
              onOpenContextMenu={handleCardContextMenu}
              onVisibleItemsChange={setCollectionVisibleItems}
              onAddTagToItem={addTagToItem}
              onOpenQuickNote={handleOpenQuickNote}
              onCopy={handleCopy}
              onCopyPlainText={handleCopyPlainText}
              onCopyAndAutoPaste={handleCopyAndAutoPaste}
              onSetSelectedItemIds={setSelectedItemIds}
              onToggleSelectItem={toggleSelectItem}
              onClearSelection={clearSelection}
              onResetFilters={handleResetCollectionFilters}
              onFilterStatusChange={setCollectionFilterStatus}
            />
          </Suspense>
        ) : filteredItems.length === 0 ? (
          <HistoryEmptyState
            t={t}
            backendSearchError={backendSearchError}
            onRetryHistorySearch={handleRetryHistorySearch}
            emptyDiagnostic={emptyDiagnostic}
            canAddFromSearch={canAddFromSearch}
            addFromSearchButtonRef={addFromSearchButtonRef}
            addToHistoryFromSearchButtonRef={addToHistoryFromSearchButtonRef}
            addFromSearchQuery={addFromSearchQuery}
            quickAddPending={quickAddPending}
            quickAddMode={quickAddMode}
            onAddToFavorites={addSearchQueryToFavorites}
            onAddToHistory={addSearchQueryToHistory}
            onAddActionKeyDown={handleAddFromSearchActionKeyDown}
            onStartQuickCapture={openQuickInput}
            onReplayGuide={() => startTour()}
            onResetAllFilters={handleResetAllFilters}
          />
        ) : (
          <Virtuoso
            ref={virtuosoRef}
            className="history-stream-virtuoso"
            components={virtuosoComponents}
            totalCount={filteredItems.length}
            initialItemCount={Math.min(filteredItems.length, 12)}
            computeItemKey={computeItemKey}
            itemContent={renderVirtualRow}
            endReached={handleEndReached}
            rangeChanged={handleRangeChanged}
            increaseViewportBy={VIRTUOSO_INCREASE_VIEWPORT}
          />
        )}
        {!isCollectionMode && showJumpToLatest && (
          <button
            type="button"
            className="history-jump-top-btn"
            onClick={handleJumpToLatest}
            title={t('history.backToTop')}
            aria-label={t('history.backToTop')}
          >
            <ArrowUp size={14} />
          </button>
        )}
        {quickAddFeedback && (
          <div className="history-inline-feedback" role="status" aria-live="polite">
            <div className={`history-inline-feedback-card ${quickAddFeedback.type || 'info'}`}>
              <div className="history-inline-feedback-text">
                <div className="history-inline-feedback-message">{quickAddFeedback.message}</div>
                {quickAddFeedback.detail && (
                  <div className="history-inline-feedback-detail">{quickAddFeedback.detail}</div>
                )}
              </div>
              {quickAddFeedback.undoable && (
                <button
                  type="button"
                  className="history-inline-feedback-undo"
                  onClick={handleUndoAddFromSearch}
                  disabled={quickAddUndoPending}
                >
                  {quickAddUndoPending ? t('app.loading') : (t('app.undo', { defaultValue: t('workbench.undo') }))}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {contextMenuState && (
        <Suspense fallback={null}>
          <HistoryContextMenu
            state={contextMenuState}
            menuRef={contextMenuRef}
            t={t}
            enableQuickPaste={autoPasteOnDoubleClick}
            emailRelayEnabled={emailRelayEnabled}
            onAction={handleContextMenuAction}
          />
        </Suspense>
      )}

      {quickTagPopoverState && (
        <QuickTagPopover
          item={quickTagPopoverState.item}
          anchorPosition={quickTagPopoverState.anchorPosition}
          availableUserTags={pureUserTags}
          isMiniMode={isMiniMode}
          onClose={() => setQuickTagPopoverState(null)}
          onUpdateTags={updateItemTags}
          onAddTag={addTagToItem}
          onRemoveTag={removeTagFromItem}
        />
      )}

      {quickNotePopoverState && (
        <QuickNotePopover
          item={quickNotePopoverState.item}
          anchorPosition={quickNotePopoverState.anchorPosition}
          isMiniMode={isMiniMode}
          onClose={handleCloseQuickNote}
          onSaveNote={handleSaveQuickNote}
        />
      )}

      <HistoryCleanupFooter
        t={t}
        language={i18n.language}
        showFavoritesOnly={showFavoritesOnly}
        autoCleanupEnabled={autoCleanupEnabled}
        cleanupMaxItems={cleanupMaxItems}
        cleanupMaxAgeDays={cleanupMaxAgeDays}
        onOpenCleanupSettings={handleOpenCleanupSettings}
      />

      {selectedCount > 0 && panelMode !== 'compare' && (
        <MultiSelectBar {...multiSelectBarProps} />
      )}
    </div>
  );
}

export default HistoryStream;
