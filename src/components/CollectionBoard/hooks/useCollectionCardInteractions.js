import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  getCollectionFavoriteItems,
  reorderCollectionFavoriteItems,
} from '../../../services/clipboardService';
import {
  SORT_MODE_LONG_PRESS_MOVE_PX,
  SORT_MODE_LONG_PRESS_MS,
  shouldIgnoreCardDoubleClickTarget,
  shouldIgnoreLongPressTarget,
} from '../../../utils/previewInteractionPolicy';
import { hasActiveModalOverlay } from '../../../utils/domHelpers';
import useCardClickDoubleClick from '../../../hooks/useCardClickDoubleClick';

const moveItemInArray = (list, fromIndex, toIndex) => {
  const next = list.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
};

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
  const [collectionSortMode, setCollectionSortMode] = useState(false);
  const [collectionSortAnchorItemId, setCollectionSortAnchorItemId] = useState(null);
  const [showSortEntryToast, setShowSortEntryToast] = useState(false);

  const collectionSortAnchorRef = useRef(null);
  const collectionSortLongPressTimerRef = useRef(null);
  const collectionSortEntryToastTimerRef = useRef(null);
  const collectionSortLongPressPointerRef = useRef({ pointerId: null, x: 0, y: 0 });
  const suppressNextCardClickRef = useRef(false);
  const selectionAnchorIndexRef = useRef(-1);
  const reorderSeqRef = useRef(0);
  const reorderQueueRef = useRef(Promise.resolve());
  const isMountedRef = useRef(true);

  const isCollectionSortMode = !isMiniMode && collectionSortMode;

  const onCollectionDoubleClickAction = useCallback((item) => {
    onCopyAndAutoPaste?.(item, 'collection', { bypassInternalSourceProtection: true });
  }, [onCopyAndAutoPaste]);

  const {
    clearPendingClick: clearCollectionCardClickTimer,
    handleCardClickSequence,
    handleCardDoubleClickSequence,
  } = useCardClickDoubleClick({
    onDoubleClickAction: onCollectionDoubleClickAction,
    disabled: isCollectionSortMode,
  });

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const clearCollectionSortLongPressTimer = useCallback(() => {
    if (collectionSortLongPressTimerRef.current) {
      clearTimeout(collectionSortLongPressTimerRef.current);
      collectionSortLongPressTimerRef.current = null;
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

  useEffect(() => () => {
    clearCollectionSortLongPressTimer();
    if (collectionSortEntryToastTimerRef.current) {
      clearTimeout(collectionSortEntryToastTimerRef.current);
      collectionSortEntryToastTimerRef.current = null;
    }
  }, [clearCollectionSortLongPressTimer]);

  const handleFinishCollectionSortMode = useCallback(() => {
    setCollectionSortMode(false);
    setCollectionSortAnchorItemId(null);
    setShowSortEntryToast(false);
    clearCollectionSortLongPressTimer();
    collectionSortLongPressPointerRef.current.pointerId = null;
    collectionSortAnchorRef.current = null;
  }, [clearCollectionSortLongPressTimer]);

  useEffect(() => {
    if (!isCollectionSortMode) return undefined;
    const handleEscape = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
      if (hasActiveModalOverlay()) return;
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      handleFinishCollectionSortMode();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [handleFinishCollectionSortMode, isCollectionSortMode]);

  useLayoutEffect(() => {
    if (!isCollectionSortMode) return undefined;
    const anchor = collectionSortAnchorRef.current;
    if (!anchor) return undefined;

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
  }, [collectionCardRefsRef, collectionGridRef, isCollectionSortMode]);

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
    onReorderStart?.();
    reorderQueueRef.current = reorderQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        try {
          await reorderCollectionFavoriteItems(orderedIds);
        } catch (error) {
          console.error('[CollectionBoard] persist favorite order failed:', error);
          if (!isMountedRef.current || seq !== reorderSeqRef.current) return;
          try {
            const latest = await getCollectionFavoriteItems();
            if (!isMountedRef.current || seq !== reorderSeqRef.current) return;
            setBackendItems(Array.isArray(latest) ? latest : []);
          } catch (refreshError) {
            console.error('[CollectionBoard] refresh favorite items after reorder failed:', refreshError);
          }
        } finally {
          onReorderEnd?.();
        }
      });
  }, [backendItems, onReorderEnd, onReorderStart, setBackendItems]);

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
    collectionCardRefsRef,
    collectionGridRef,
    isCollectionSortMode,
    isMiniMode,
    setActiveItemId,
    setOpenColorPickerItemId,
    showCollectionSortEntryToast,
  ]);

  const handleCollectionCardClick = useCallback((item, event) => {
    if (shouldIgnoreCardDoubleClickTarget(event.target, event.currentTarget)) {
      return;
    }
    if (suppressNextCardClickRef.current) {
      suppressNextCardClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    clearCollectionCardClickTimer();
    setActiveItemId(item.id);
    setOpenColorPickerItemId(null);
    const clickedIndex = collectionItems.findIndex((candidate) => candidate.id === item.id);
    if (event.shiftKey && clickedIndex >= 0) {
      event.preventDefault();
      const anchor = selectionAnchorIndexRef.current >= 0
        ? Math.min(collectionItems.length - 1, selectionAnchorIndexRef.current)
        : clickedIndex;
      const start = Math.min(anchor, clickedIndex);
      const end = Math.max(anchor, clickedIndex);
      const rangeIds = collectionItems.slice(start, end + 1).map((candidate) => candidate.id);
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
    if (selectedItemIds.length > 0) {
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
      onBeforeFallbackDoubleClick: clearCollectionSortLongPressTimer,
      onSingleClick: (targetItem) => onOpenPreview?.(targetItem),
    });
  }, [
    clearCollectionCardClickTimer,
    clearCollectionSortLongPressTimer,
    collectionItems,
    handleCardClickSequence,
    isCollectionSortMode,
    onOpenPreview,
    onSetSelectedItemIds,
    onToggleSelectItem,
    selectedItemIds.length,
    setActiveItemId,
    setOpenColorPickerItemId,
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
    handleCardDoubleClickSequence,
    setActiveItemId,
    setOpenColorPickerItemId,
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
