import { memo, useCallback, useMemo, useState } from 'react';
import { Virtuoso } from 'react-virtuoso';
import {
  DndContext,
  DragOverlay,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

const SORT_VIRTUOSO_INCREASE_VIEWPORT = { top: 240, bottom: 360 };

function SortableCollectionItem({ id, disabled, className, rowGap, children }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled });

  const sortableAttributes = { ...attributes };
  delete sortableAttributes.role;
  delete sortableAttributes.tabIndex;

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
    zIndex: isDragging ? 200 : 'auto',
    touchAction: 'none',
    paddingBottom: `${rowGap}px`,
  };

  return (
    <div ref={setNodeRef} className={className} style={style} {...sortableAttributes} {...listeners}>
      {children}
    </div>
  );
}

function CollectionSortableGrid({
  items,
  itemIds,
  dragEnabled,
  rowGap = 4,
  initialAnchorIndex = -1,
  virtuosoRef,
  scrollerComponent,
  onScrollerRef,
  onEndReached,
  onDragEnd,
  renderCard,
}) {
  const [activeDragId, setActiveDragId] = useState(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const itemsById = useMemo(() => {
    const map = new Map();
    items.forEach((item, index) => {
      if (item?.id) map.set(item.id, { item, index });
    });
    return map;
  }, [items]);

  const activeDragEntry = activeDragId ? itemsById.get(activeDragId) : null;

  const virtuosoComponents = useMemo(() => (
    scrollerComponent ? { Scroller: scrollerComponent } : undefined
  ), [scrollerComponent]);

  const initialTopMostItemIndex = useMemo(() => (
    initialAnchorIndex > 0 && initialAnchorIndex < items.length
      ? { index: initialAnchorIndex, align: /** @type {'center'} */ ('center') }
      : 0
  ), [initialAnchorIndex, items.length]);

  const handleDragStart = useCallback((event) => {
    setActiveDragId(event?.active?.id ?? null);
  }, []);

  const handleDragCancel = useCallback(() => {
    setActiveDragId(null);
  }, []);

  const handleDragEndWrapped = useCallback((event) => {
    setActiveDragId(null);
    onDragEnd?.(event);
  }, [onDragEnd]);

  const computeItemKey = useCallback(
    (index) => items[index]?.id ?? index,
    [items],
  );

  const renderSortableRow = useCallback((index) => {
    const item = items[index];
    if (!item) return null;
    return (
      <SortableCollectionItem
        id={item.id}
        disabled={!dragEnabled}
        rowGap={rowGap}
        className="collection-grid-item"
      >
        {renderCard(item, index)}
      </SortableCollectionItem>
    );
  }, [dragEnabled, items, renderCard, rowGap]);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragCancel={handleDragCancel}
      onDragEnd={handleDragEndWrapped}
    >
      <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
        <Virtuoso
          ref={virtuosoRef}
          className="collection-virtuoso"
          scrollerRef={onScrollerRef}
          components={virtuosoComponents}
          totalCount={items.length}
          initialTopMostItemIndex={initialTopMostItemIndex}
          computeItemKey={computeItemKey}
          itemContent={renderSortableRow}
          endReached={onEndReached}
          increaseViewportBy={SORT_VIRTUOSO_INCREASE_VIEWPORT}
        />
      </SortableContext>
      <DragOverlay dropAnimation={null}>
        {activeDragEntry ? (
          <div className="collection-drag-overlay-card">
            {renderCard(activeDragEntry.item, activeDragEntry.index, { isDragOverlay: true })}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

export default memo(CollectionSortableGrid);
