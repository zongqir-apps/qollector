import { useCallback, useEffect, useRef } from 'react';
import useAppStore from '../../../store/useAppStore';
import { shouldIgnoreCardDoubleClickTarget } from '../../../utils/previewInteractionPolicy';
import useCardClickDoubleClick from '../../../hooks/useCardClickDoubleClick';
import useCollectionSortMode from './useCollectionSortMode';

export default function useCollectionCardInteractions({
  isMiniMode,
  backendItems,
  collectionItems = backendItems,
  setBackendItems,
  onReorderStart = null,
  onReorderEnd = null,
  selectedItemIds,
  selectedItemIdSet,
  collectionGridRef,
  collectionCardRefsRef,
  setActiveItemId,
  setOpenColorPickerItemId,
  onOpenPreview,
  onOpenContextMenu,
  onOpenQuickNote,
  onCopy,
  onCopyAndAutoPaste,
  onSetSelectedItemIds,
  onToggleSelectItem,
}) {
  const backendItemsRef = useRef(backendItems);
  const collectionItemsRef = useRef(collectionItems);
  const selectedItemIdsRef = useRef(selectedItemIds);
  const selectedItemIdSetRef = useRef(selectedItemIdSet);
  const selectionAnchorIndexRef = useRef(-1);

  useEffect(() => {
    backendItemsRef.current = backendItems;
  }, [backendItems]);

  useEffect(() => {
    collectionItemsRef.current = collectionItems;
  }, [collectionItems]);

  useEffect(() => {
    selectedItemIdsRef.current = selectedItemIds;
    selectedItemIdSetRef.current = selectedItemIdSet;
  }, [selectedItemIds, selectedItemIdSet]);

  const {
    isCollectionSortMode,
    collectionSortAnchorItemId,
    showSortEntryToast,
    suppressNextCardClickRef,
    clearSuppressNextClick,
    clearCollectionSortLongPressTimer,
    collectionSortLongPressPointerRef,
    handleFinishCollectionSortMode,
    handleCollectionDragEnd,
    handleCollectionCardPointerDown,
    handleCollectionCardPointerMove,
    handleCollectionCardPointerUp,
  } = useCollectionSortMode({
    isMiniMode,
    backendItemsRef,
    setBackendItems,
    onReorderStart,
    onReorderEnd,
    collectionGridRef,
    collectionCardRefsRef,
    setActiveItemId,
    setOpenColorPickerItemId,
  });

  const onCollectionDoubleClickAction = useCallback((item) => {
    onCopyAndAutoPaste?.(item, 'collection', { bypassInternalSourceProtection: true });
  }, [onCopyAndAutoPaste]);

  const {
    clearPendingClick: clearCollectionCardClickTimer,
    handleCardClickSequence,
    handleCardDoubleClickSequence,
  } = useCardClickDoubleClick({
    onDoubleClickAction: onCollectionDoubleClickAction,
    disabled: isCollectionSortMode || selectedItemIds.length > 0,
  });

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

  const handleCollectionCardClick = useCallback((item, event) => {
    if (shouldIgnoreCardDoubleClickTarget(event.target, event.currentTarget)) {
      return;
    }
    if (suppressNextCardClickRef.current) {
      clearSuppressNextClick();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    clearCollectionCardClickTimer();
    setActiveItemId(item.id);
    setOpenColorPickerItemId(null);

    const currentItems = collectionItemsRef.current || [];
    const currentSelectedIds = selectedItemIdsRef.current || [];
    const clickedIndex = currentItems.findIndex((candidate) => candidate.id === item.id);
    if (clickedIndex >= 0) {
      useAppStore.getState().setFocusedIndex(clickedIndex);
    }

    if (event.shiftKey && clickedIndex >= 0) {
      event.preventDefault();
      const anchor = selectionAnchorIndexRef.current >= 0
        ? Math.min(currentItems.length - 1, selectionAnchorIndexRef.current)
        : clickedIndex;
      const start = Math.min(anchor, clickedIndex);
      const end = Math.max(anchor, clickedIndex);
      const rangeIds = currentItems.slice(start, end + 1).map((candidate) => candidate.id);
      if (rangeIds.length > 0) {
        onSetSelectedItemIds?.(rangeIds);
        selectionAnchorIndexRef.current = anchor;
      }
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      if (clickedIndex >= 0) selectionAnchorIndexRef.current = clickedIndex;
      onToggleSelectItem?.(item.id);
      return;
    }
    if (currentSelectedIds.length > 0) {
      event.preventDefault();
      if (clickedIndex >= 0) selectionAnchorIndexRef.current = clickedIndex;
      onToggleSelectItem?.(item.id);
      return;
    }
    if (clickedIndex >= 0) {
      selectionAnchorIndexRef.current = clickedIndex;
    }
    if (isCollectionSortMode) {
      return;
    }

    handleCardClickSequence(item, event, {
      preserveTextSelection: true,
      onBeforeFallbackDoubleClick: clearCollectionSortLongPressTimer,
      onSingleClick: (targetItem) => onOpenPreview?.(targetItem),
    });
  }, [
    clearCollectionCardClickTimer,
    clearCollectionSortLongPressTimer,
    clearSuppressNextClick,
    handleCardClickSequence,
    isCollectionSortMode,
    onOpenPreview,
    onSetSelectedItemIds,
    onToggleSelectItem,
    setActiveItemId,
    setOpenColorPickerItemId,
    suppressNextCardClickRef,
  ]);

  const handleCollectionCardDoubleClick = useCallback((item, event) => {
    handleCardDoubleClickSequence(item, event, {
      onBeforeDoubleClick: () => {
        clearCollectionSortLongPressTimer();
        collectionSortLongPressPointerRef.current.pointerId = null;
        setActiveItemId(item.id);
        setOpenColorPickerItemId(null);
      },
    });
  }, [
    clearCollectionSortLongPressTimer,
    collectionSortLongPressPointerRef,
    handleCardDoubleClickSequence,
    setActiveItemId,
    setOpenColorPickerItemId,
  ]);

  const handleCollectionCardContextMenu = useCallback((item, index, event) => {
    clearCollectionSortLongPressTimer();
    clearCollectionCardClickTimer();
    collectionSortLongPressPointerRef.current.pointerId = null;
    setActiveItemId(item.id);
    if (typeof index === 'number' && index >= 0) {
      useAppStore.getState().setFocusedIndex(index);
    }
    if ((selectedItemIdsRef.current?.length || 0) > 0 && !selectedItemIdSetRef.current?.has(item.id)) {
      onSetSelectedItemIds?.([item.id]);
    }
    onOpenContextMenu?.(item, index, event, 'collection');
  }, [
    clearCollectionSortLongPressTimer,
    clearCollectionCardClickTimer,
    collectionSortLongPressPointerRef,
    onOpenContextMenu,
    onSetSelectedItemIds,
    setActiveItemId,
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
    setActiveItemId,
    setOpenColorPickerItemId,
  ]);

  return {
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
  };
}
