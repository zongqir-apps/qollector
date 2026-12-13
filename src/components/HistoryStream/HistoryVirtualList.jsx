import { forwardRef, memo, useCallback, useMemo } from 'react';
import { Virtuoso } from 'react-virtuoso';
import HistoryVirtualRow from './HistoryVirtualRow';

const VIRTUOSO_INCREASE_VIEWPORT = { top: 200, bottom: 400 };

const VirtuosoScroller = forwardRef(
  /** @param {any} props @param {any} ref */
  function VirtuosoScroller(props, ref) {
    const { className = '', ...rest } = props;
    return <div ref={ref} className={`history-stream-scroller ${className}`.trim()} {...rest} />;
  },
);

const HistoryListFooter = memo(
  /** @param {{ context?: any }} props */
  function HistoryListFooter({ context }) {
    if (!context?.shouldShowLoadGuard) return null;
    return (
      <div className="history-load-guard state-panel" role="status" aria-live="polite">
        <div className="history-load-guard-message">{context.loadGuardMessage}</div>
        <button
          type="button"
          className="history-load-guard-action"
          onClick={context.onFocusSearchInput}
        >
          {context.loadGuardAction}
        </button>
      </div>
    );
  },
);

const VIRTUOSO_COMPONENTS = {
  Scroller: VirtuosoScroller,
  Footer: HistoryListFooter,
};

function HistoryVirtualList({
  virtuosoRef,
  filteredItems,
  rowCommonProps,
  searchTerms,
  searchTermsKey,
  searchExplainCache,
  language,
  t,
  selectedCount,
  selectedItemIdSet,
  onCardClick,
  onCardDoubleClick,
  onEndReached,
  onRangeChanged,
  shouldShowLoadGuard,
  onFocusSearchInput,
}) {
  const computeItemKey = useCallback(
    (index) => filteredItems[index]?.id ?? index,
    [filteredItems],
  );

  const virtuosoContext = useMemo(() => ({
    shouldShowLoadGuard,
    loadGuardMessage: t('search.loadGuard.message'),
    loadGuardAction: t('search.loadGuard.action'),
    onFocusSearchInput,
  }), [onFocusSearchInput, shouldShowLoadGuard, t]);

  const renderVirtualRow = useCallback((index) => {
    const item = filteredItems[index];
    if (!item) return null;
    const searchExplain = searchTermsKey
      ? searchExplainCache.getOrCompute(item, searchTerms, searchTermsKey, t, language)
      : null;

    return (
      <HistoryVirtualRow
        {...rowCommonProps}
        item={item}
        index={index}
        searchExplain={searchExplain}
        isSelectionMode={selectedCount > 0}
        isMultiSelected={selectedItemIdSet.has(item.id)}
        onCardClick={onCardClick}
        onCardDoubleClick={onCardDoubleClick}
      />
    );
  }, [
    filteredItems,
    language,
    onCardClick,
    onCardDoubleClick,
    rowCommonProps,
    searchExplainCache,
    searchTerms,
    searchTermsKey,
    selectedCount,
    selectedItemIdSet,
    t,
  ]);

  return (
    <Virtuoso
      ref={virtuosoRef}
      className="history-stream-virtuoso"
      components={VIRTUOSO_COMPONENTS}
      context={virtuosoContext}
      totalCount={filteredItems.length}
      computeItemKey={computeItemKey}
      itemContent={renderVirtualRow}
      endReached={onEndReached}
      rangeChanged={onRangeChanged}
      increaseViewportBy={VIRTUOSO_INCREASE_VIEWPORT}
    />
  );
}

export default memo(HistoryVirtualList);
