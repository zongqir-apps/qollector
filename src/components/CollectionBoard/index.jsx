import { forwardRef, lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Virtuoso } from 'react-virtuoso';
import useAppStore from '../../store/useAppStore';
import useEscapeDismiss from '../hooks/useEscapeDismiss';
import { withCardBackgroundInMetadata } from '../../utils/cardBackgrounds';
import { getCardTagPreviewLimit } from '../../utils/cardDensity';
import CollectionCard from './CollectionCard';
import CollectionTagRail from './CollectionTagRail';
import useCollectionBackendData, {
  getCollectionUserTags,
  normalizeCollectionTag,
} from './hooks/useCollectionBackendData';
import useCollectionCardInteractions from './hooks/useCollectionCardInteractions';

const CollectionSortableGrid = lazy(() => import('./CollectionSortableGrid'));

const VIRTUOSO_INCREASE_VIEWPORT = { top: 200, bottom: 400 };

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

  const [userActiveItemId, setUserActiveItemId] = useState(null);
  const [prevFocusedIndex, setPrevFocusedIndex] = useState(focusedIndex);
  const [showTagEditor, setShowTagEditor] = useState(false);
  const [draftTag, setDraftTag] = useState('');
  const [tagEditorBusy, setTagEditorBusy] = useState(false);
  const [tagEditorFeedback, setTagEditorFeedback] = useState('');
  const [openColorPickerItemId, setOpenColorPickerItemId] = useState(null);

  const colorPickerRef = useRef(null);
  const collectionGridRef = useRef(null);
  const virtuosoRef = useRef(null);
  const collectionCardRefsRef = useRef(new Map());

  const {
    selectedCollectionTags,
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
    collectionItems,
    totalCollectionTagsCount,
    visibleCollectionTags,
    collectionTagCounts,
    sessionUnfavoritedMapRef,
    patchCollectionItem,
    handleLoadMore,
    handleRetryCollectionLoad,
    toggleRailTag,
  } = useCollectionBackendData({
    t,
    language: i18n.language,
    searchQuery,
    selectedType,
    selectedDateRange,
    itemsRevision,
    isMiniMode,
    deletedItemIds,
  });

  const isBackendBusy = backendLoading || backendFiltering;
  const backendStateError = backendFilterError || backendError;

  const itemsById = useMemo(() => {
    const map = new Map();
    collectionItems.forEach((item) => map.set(item.id, item));
    return map;
  }, [collectionItems]);
  const selectedItemIdSet = useMemo(() => new Set(selectedItemIds), [selectedItemIds]);
  const selectedCollectionTagSet = useMemo(() => new Set(selectedCollectionTags), [selectedCollectionTags]);
  const collectionItemIds = useMemo(() => collectionItems.map((item) => item.id), [collectionItems]);

  // Sync keyboard focus updates to active card during render without cascading effects.
  if (focusedIndex !== prevFocusedIndex) {
    setPrevFocusedIndex(focusedIndex);
    if (focusedIndex >= 0 && focusedIndex < collectionItems.length) {
      const targetItem = collectionItems[focusedIndex];
      if (targetItem?.id) {
        setUserActiveItemId(targetItem.id);
      }
    }
  }

  const activeItemId = (userActiveItemId && itemsById.has(userActiveItemId))
    ? userActiveItemId
    : (collectionItems[0]?.id ?? null);
  const effectiveOpenColorPickerItemId = (openColorPickerItemId && itemsById.has(openColorPickerItemId))
    ? openColorPickerItemId
    : null;

  const {
    isCollectionSortMode,
    collectionSortAnchorItemId,
    showSortEntryToast,
    handleFinishCollectionSortMode,
    handleCollectionDragEnd,
    handleCollectionCardClick,
    handleCollectionCardDoubleClick,
    handleCollectionCardContextMenu,
    handleCollectionCardKeyDown,
    handleCollectionCardPointerDown,
    handleCollectionCardPointerMove,
    handleCollectionCardPointerUp,
  } = useCollectionCardInteractions({
    isMiniMode,
    backendItems,
    collectionItems,
    setBackendItems,
    onReorderStart: markReorderStart,
    onReorderEnd: markReorderEnd,
    selectedItemIds,
    selectedItemIdSet,
    collectionGridRef,
    collectionCardRefsRef,
    setActiveItemId: setUserActiveItemId,
    setOpenColorPickerItemId,
    onOpenPreview,
    onOpenContextMenu,
    onOpenQuickNote,
    onCopyAndAutoPaste,
    onSetSelectedItemIds,
    onToggleSelectItem,
  });

  const shouldUseDndLayout = !isMiniMode && isCollectionSortMode;

  useEscapeDismiss(Boolean(effectiveOpenColorPickerItemId), () => {
    setOpenColorPickerItemId(null);
  });

  useEffect(() => {
    if (!effectiveOpenColorPickerItemId) return undefined;
    const handlePointerDown = (event) => {
      if (colorPickerRef.current?.contains(event.target)) return;
      setOpenColorPickerItemId(null);
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [effectiveOpenColorPickerItemId]);

  useEffect(() => {
    onVisibleItemsChange?.(collectionItems);
  }, [collectionItems, onVisibleItemsChange]);

  useEffect(() => {
    onFilterStatusChange?.({ busy: isBackendBusy, error: backendStateError });
  }, [isBackendBusy, backendStateError, onFilterStatusChange]);

  const collectionItemsRef = useRef(collectionItems);
  useEffect(() => {
    collectionItemsRef.current = collectionItems;
  }, [collectionItems]);

  useEffect(() => {
    const currentItems = collectionItemsRef.current;
    if (focusedIndex < 0 || focusedIndex >= currentItems.length) return;
    const targetItem = currentItems[focusedIndex];
    if (!targetItem?.id) return;
    if (virtuosoRef.current?.scrollToIndex) {
      virtuosoRef.current.scrollToIndex({ index: focusedIndex, align: 'auto', behavior: 'auto' });
      return;
    }
    const node = collectionCardRefsRef.current.get(targetItem.id);
    node?.scrollIntoView?.({ block: 'nearest', behavior: 'auto' });
  }, [focusedIndex, shouldUseDndLayout]);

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
  }, [normalizedSelectedType, selectedDateRange, t, truncatedCollectionQuery]);

  const hasCollectionFilterSummary = collectionFilterSummaryParts.length > 0;
  const hasCollectionFilter = selectedCollectionTags.length > 0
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
    const normalized = normalizeCollectionTag(draftTag);
    if (!normalized || !activeItem || tagEditorBusy) return;
    const existingTags = getCollectionUserTags(activeItem);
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
      setTagEditorFeedback(t('multiSelect.addTagFailed', { error: message || t('item.unknown') }));
      setTagEditorBusy(false);
    }
  }, [activeItem, closeTagEditor, draftTag, onAddTagToItem, setSelectedCollectionTags, t, tagEditorBusy]);

  const handleTagInputKeyDown = useCallback((event) => {
    if (event.isComposing || event.nativeEvent?.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeTagEditor();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      void submitTag();
    }
  }, [closeTagEditor, submitTag]);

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
        sessionUnfavoritedMapRef.current.set(item.id, {
          item: { ...item, is_favorite: false },
          index: currentIndex >= 0 ? currentIndex : 0,
        });
      } else {
        sessionUnfavoritedMapRef.current.delete(item.id);
      }
      patchCollectionItem(item.id, {
        is_favorite: nextFavoriteState,
        _sessionUnfavorited: !nextFavoriteState,
      });
      return nextFavoriteState;
    } catch (error) {
      console.error('[CollectionBoard] toggle favorite failed:', error);
      return item.is_favorite;
    }
  }, [backendItems, onToggleFavorite, patchCollectionItem, sessionUnfavoritedMapRef]);

  const handleSetCardBackground = useCallback(async (item, backgroundId) => {
    if (!item?.id) return;
    const metadata = withCardBackgroundInMetadata(item.metadata, backgroundId);
    const updatedAt = Math.floor(Date.now() / 1000);
    try {
      const ok = await onSetCardBackground?.(item, backgroundId);
      if (ok === false) return;
      patchCollectionItem(item.id, { metadata, updated_at: updatedAt });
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

  const handleQuickPasteCollectionCard = useCallback((item) => {
    if (!item?.id) return;
    onCopyAndAutoPaste?.(item, 'collection', { bypassInternalSourceProtection: true });
  }, [onCopyAndAutoPaste]);

  const handleCopyTranslation = useCallback(async (text) => {
    if (!text) return false;
    if (onCopyPlainText) {
      const ok = await onCopyPlainText(text, 'collection');
      return ok !== false;
    }
    const ok = await useAppStore.getState().handleCopyPlainText(text, 'collection');
    return ok !== false;
  }, [onCopyPlainText]);

  const rowGap = isMiniMode ? 2 : 4;
  const collectionDragEnabled = collectionItems.length > 1 && shouldUseDndLayout;
  const sortAnchorIndex = useMemo(() => (
    collectionSortAnchorItemId
      ? collectionItems.findIndex((candidate) => candidate.id === collectionSortAnchorItemId)
      : -1
  ), [collectionItems, collectionSortAnchorItemId]);

  const renderCardElement = useCallback((item, index, options = {}) => {
    const isDragOverlay = Boolean(options?.isDragOverlay);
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
        isSortAnchor={!isDragOverlay && collectionSortAnchorItemId === item.id}
        isColorPickerOpen={!isDragOverlay && effectiveOpenColorPickerItemId === item.id}
        selectedCollectionTagSet={selectedCollectionTagSet}
        collectionTagPreviewLimit={collectionTagPreviewLimit}
        registerCardRef={isDragOverlay ? undefined : setCollectionCardRef}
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
        onQuickPaste={handleQuickPasteCollectionCard}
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
    effectiveOpenColorPickerItemId,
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
    handleQuickPasteCollectionCard,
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
        const clickedInteractive = event.target instanceof Element
          && event.target.closest('.collection-card, .collection-tag-rail-wrap, .collection-retry-btn');
        if (clickedInteractive) {
          event.stopPropagation();
          return;
        }
        if (selectedItemIds.length > 0) {
          event.stopPropagation();
          onClearSelection?.();
          return;
        }
        if (useAppStore.getState().panelMode === 'preview') {
          event.stopPropagation();
          useAppStore.getState().backFromPreview();
        }
      }}
    >
      {!isMiniMode && (
        <CollectionTagRail
          t={t}
          collectionTagQuery={collectionTagQuery}
          setCollectionTagQuery={setCollectionTagQuery}
          selectedCollectionTags={selectedCollectionTags}
          selectedCollectionTagSet={selectedCollectionTagSet}
          onClearSelectedTags={() => setSelectedCollectionTags([])}
          totalCollectionTagsCount={totalCollectionTagsCount}
          visibleCollectionTags={visibleCollectionTags}
          collectionTagCounts={collectionTagCounts}
          onToggleRailTag={toggleRailTag}
          showTagEditor={showTagEditor}
          draftTag={draftTag}
          setDraftTag={setDraftTag}
          tagEditorBusy={tagEditorBusy}
          tagEditorFeedback={tagEditorFeedback}
          onOpenTagEditor={handleOpenTagEditor}
          onCloseTagEditor={closeTagEditor}
          onSubmitTag={submitTag}
          onTagInputKeyDown={handleTagInputKeyDown}
          isCollectionSortMode={isCollectionSortMode}
          onFinishSortMode={handleFinishCollectionSortMode}
          isBackendBusy={isBackendBusy}
          hasCollectionFilterSummary={hasCollectionFilterSummary}
          collectionFilterSummaryParts={collectionFilterSummaryParts}
          backendStateError={backendStateError}
        />
      )}

      {isBackendBusy && collectionItems.length === 0 ? (
        <div className="collection-loading state-panel state-panel--loading panel-state-stack" role="status" aria-live="polite">
          <div className="loading-spinner"></div>
          <div className="loading-text state-panel__text panel-state-text">
            {backendLoading ? t('app.loading') : t('search.searching')}
          </div>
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
        <div className="collection-virtuoso-host">
          <Suspense fallback={null}>
            <CollectionSortableGrid
              items={collectionItems}
              itemIds={collectionItemIds}
              dragEnabled={collectionDragEnabled}
              rowGap={rowGap}
              initialAnchorIndex={sortAnchorIndex}
              virtuosoRef={virtuosoRef}
              scrollerComponent={CollectionVirtuosoScroller}
              onScrollerRef={handleCollectionScrollerRef}
              onEndReached={handleLoadMore}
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
