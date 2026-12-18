import { memo, useCallback } from 'react';
import { shouldIgnoreCardDoubleClickTarget } from '../../utils/previewInteractionPolicy';
import CompactCard from './CompactCard';

function HistoryVirtualRow({
  item,
  index,
  searchExplain,
  isMultiSelected,
  isSelectionMode,
  rowGap,
  timeTick,
  onCardClick,
  onCardDoubleClick,
  onCardContextMenu,
  onStartExternalDrag,
  onQuickPaste,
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
        if (e.button !== 0) return;
        if (!(e.ctrlKey || e.metaKey || e.shiftKey)) return;
        if (shouldIgnoreCardDoubleClickTarget(e.target, e.currentTarget)) return;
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
        index={index}
        isMultiSelected={isMultiSelected}
        isSelectionMode={isSelectionMode}
        timeTick={timeTick}
        searchExplain={searchExplain}
        supportsNativeExternalDrag={supportsNativeExternalDrag}
        onStartExternalDrag={onStartExternalDrag}
        onQuickPaste={onQuickPaste}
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
