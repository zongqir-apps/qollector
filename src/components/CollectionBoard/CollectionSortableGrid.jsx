import { memo } from 'react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

function SortableCollectionItem({ id, disabled, className, children }) {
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
    opacity: isDragging ? 0.6 : 1,
    zIndex: isDragging ? 200 : 'auto',
    touchAction: 'none',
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
  onDragEnd,
  renderCard,
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={itemIds} strategy={rectSortingStrategy}>
        {items.map((item, index) => (
          <SortableCollectionItem
            key={item.id}
            id={item.id}
            disabled={!dragEnabled}
            className="collection-grid-item"
          >
            {renderCard(item, index)}
          </SortableCollectionItem>
        ))}
      </SortableContext>
    </DndContext>
  );
}

export default memo(CollectionSortableGrid);
