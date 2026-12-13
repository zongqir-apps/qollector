import { useCallback } from 'react';
import { ArrowUpDown, Check, Plus, Search, X } from 'lucide-react';
import {
  PanelSummaryBadge,
  PanelSummaryFeedback,
  PanelSummaryRow,
  PanelSummaryText,
} from '../shared/PanelSummaryRow';
import { normalizeCollectionTag } from './hooks/useCollectionBackendData';

function CollectionTagRail({
  t,
  collectionTagQuery,
  setCollectionTagQuery,
  selectedCollectionTags,
  selectedCollectionTagSet,
  onClearSelectedTags,
  totalCollectionTagsCount,
  visibleCollectionTags,
  collectionTagCounts,
  onToggleRailTag,
  showTagEditor,
  draftTag,
  setDraftTag,
  tagEditorBusy,
  tagEditorFeedback,
  onOpenTagEditor,
  onCloseTagEditor,
  onSubmitTag,
  onTagInputKeyDown,
  isCollectionSortMode,
  onFinishSortMode,
  isBackendBusy,
  hasCollectionFilterSummary,
  collectionFilterSummaryParts,
  backendStateError,
}) {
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

  const shouldShowCollectionMetaRow = isBackendBusy
    || hasCollectionFilterSummary
    || Boolean(tagEditorFeedback)
    || Boolean(backendStateError);

  return (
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
            onClick={onClearSelectedTags}
            title={selectedCollectionTags.length > 0 ? t('collection.clearTagFilter') : undefined}
          >
            {t('collection.allTags')}
            <span className="collection-tag-chip-count">{totalCollectionTagsCount}</span>
          </button>
          {visibleCollectionTags.map((tag) => (
            <button
              key={tag}
              type="button"
              className={`collection-tag-chip ${selectedCollectionTagSet.has(tag) ? 'active' : ''}`}
              onClick={() => onToggleRailTag(tag)}
            >
              {tag}
              <span className="collection-tag-chip-count">{collectionTagCounts.get(tag) || 0}</span>
            </button>
          ))}
          <button
            type="button"
            className="collection-tag-chip add"
            onClick={onOpenTagEditor}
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
                onKeyDown={onTagInputKeyDown}
                placeholder={t('collection.addTagPlaceholder')}
                autoFocus
              />
              <button
                type="button"
                className="confirm"
                onClick={() => void onSubmitTag()}
                disabled={tagEditorBusy || !normalizeCollectionTag(draftTag)}
                title={t('collection.confirmAddTag')}
                aria-label={t('collection.confirmAddTag')}
              >
                <Check size={12} />
              </button>
              <button
                type="button"
                className="cancel"
                onClick={onCloseTagEditor}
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
            onClick={onFinishSortMode}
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
            <PanelSummaryBadge className="is-busy panel-summary-item--status">
              {hasCollectionFilterSummary || selectedCollectionTags.length > 0 ? t('search.searching') : t('app.loading')}
            </PanelSummaryBadge>
          )}
          {hasCollectionFilterSummary && (
            <PanelSummaryText className="collection-filter-summary panel-summary-item--primary">
              {collectionFilterSummaryParts.join(' · ')}
            </PanelSummaryText>
          )}
          {tagEditorFeedback && (
            <PanelSummaryFeedback className="collection-tag-feedback panel-summary-item--feedback">
              {tagEditorFeedback}
            </PanelSummaryFeedback>
          )}
          {backendStateError && (
            <PanelSummaryFeedback className="collection-tag-feedback panel-summary-item--feedback" title={backendStateError}>
              {t('collection.queryFailed')}
            </PanelSummaryFeedback>
          )}
        </PanelSummaryRow>
      )}
    </div>
  );
}

export default CollectionTagRail;
