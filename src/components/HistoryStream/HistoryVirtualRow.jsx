import { memo, useCallback } from 'react';
import CompactCard from './CompactCard';

function HistoryVirtualRow({
  item,
  index,
  searchExplain,
  isSelected,
  isMultiSelected,
  isSelectionMode,
  isFocused,
  rowGap,
  copiedItemId,
  copyFeedbackSource,
  timeTick,
  onCardClick,
  onCardDoubleClick,
  onCardContextMenu,
  onStartExternalDrag,
  onToggleFavorite,
  onOpenItem,
  onRevealInFolder,
  onSetCardBackground,
  onTagClick,
  onToggleMultiSelect,
  supportsNativeExternalDrag,
  onOpenQuickNote,
}) {
  const handleToggleMultiSelect = useCallback(() => {
    onToggleMultiSelect?.(item, index);
  }, [onToggleMultiSelect, item, index]);

  const handleDoubleClick = useCallback((e) => {
    onCardDoubleClick(item, e);
  }, [onCardDoubleClick, item]);

  return (
    <div
      className="history-stream-row"
      data-item-id={item.id}
      style={{ paddingBottom: `${rowGap}px` }}
      onMouseDownCapture={(e) => {
        if (!(e.ctrlKey || e.metaKey || e.shiftKey)) return;
        e.stopPropagation();
        e.preventDefault();
        onCardClick(item, index, e);
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.ctrlKey || e.metaKey || e.shiftKey) {
          e.preventDefault();
          return;
        }
        onCardClick(item, index, e);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onCardContextMenu?.(item, index, e);
      }}
    >
      <CompactCard
        item={item}
        isSelected={isSelected}
        isMultiSelected={isMultiSelected}
        isSelectionMode={isSelectionMode}
        isFocused={isFocused}
        isCopied={copiedItemId === item.id && copyFeedbackSource === 'history'}
        timeTick={timeTick}
        searchExplain={searchExplain}
        supportsNativeExternalDrag={supportsNativeExternalDrag}
        onStartExternalDrag={onStartExternalDrag}
        onToggleFavorite={onToggleFavorite}
        onOpenItem={onOpenItem}
        onRevealInFolder={onRevealInFolder}
        onSetCardBackground={onSetCardBackground}
        onTagClick={onTagClick}
        onToggleMultiSelect={handleToggleMultiSelect}
        onDoubleClick={handleDoubleClick}
        onOpenQuickNote={onOpenQuickNote}
      />
    </div>
  );
}

export default memo(HistoryVirtualRow);
