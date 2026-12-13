import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  getCollectionFavoriteItems,
  reorderCollectionFavoriteItems,
} from '../../../services/clipboardService';
import {
  SORT_MODE_LONG_PRESS_MOVE_PX,
  SORT_MODE_LONG_PRESS_MS,
  shouldIgnoreLongPressTarget,
} from '../../../utils/previewInteractionPolicy';
import { hasActiveModalOverlay } from '../../../utils/domHelpers';
import useIsMounted from '../../hooks/useIsMounted';

const moveItemInArray = (list, fromIndex, toIndex) => {
  const next = list.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
};

/**
 * Encapsulates CollectionBoard long-press sort mode entry, Suspense-safe scroll
 * anchor compensation, Escape exit, and serialized drag-and-drop persistence.
 */
export default function useCollectionSortMode({
  isMiniMode,
  backendItemsRef,
  setBackendItems,
  onReorderStart = null,
  onReorderEnd = null,
  collectionGridRef,
  collectionCardRefsRef,
  setActiveItemId,
  setOpenColorPickerItemId,
}) {
  const [collectionSortMode, setCollectionSortMode] = useState(false);
  const [collectionSortAnchorItemId, setCollectionSortAnchorItemId] = useState(null);
  const [showSortEntryToast, setShowSortEntryToast] = useState(false);
  const [prevMiniMode, setPrevMiniMode] = useState(isMiniMode);

  if (isMiniMode !== prevMiniMode) {
    setPrevMiniMode(isMiniMode);
    if (isMiniMode) {
      setCollectionSortMode(false);
      setCollectionSortAnchorItemId(null);
      setShowSortEntryToast(false);
    }
  }

  const collectionSortAnchorRef = useRef(null);
  const collectionSortLongPressTimerRef = useRef(null);
  const collectionSortEntryToastTimerRef = useRef(null);
  const suppressClickClearTimerRef = useRef(null);
  const collectionSortLongPressPointerRef = useRef({ pointerId: null, x: 0, y: 0 });
  const suppressNextCardClickRef = useRef(false);
  const reorderSeqRef = useRef(0);
  const reorderQueueRef = useRef(Promise.resolve());
  const mountedRef = useIsMounted();

  const isCollectionSortMode = !isMiniMode && collectionSortMode;

  const clearCollectionSortLongPressTimer = useCallback(() => {
    if (collectionSortLongPressTimerRef.current) {
      clearTimeout(collectionSortLongPressTimerRef.current);
      collectionSortLongPressTimerRef.current = null;
    }
  }, []);

  const clearSuppressNextClick = useCallback(() => {
    suppressNextCardClickRef.current = false;
    if (suppressClickClearTimerRef.current) {
      clearTimeout(suppressClickClearTimerRef.current);
      suppressClickClearTimerRef.current = null;
    }
  }, []);

  const armSuppressNextClick = useCallback(() => {
    clearSuppressNextClick();
    suppressNextCardClickRef.current = true;
    // Safety auto-clear so entering sort mode without releasing over a card never eats a later click.
    suppressClickClearTimerRef.current = setTimeout(() => {
      suppressNextCardClickRef.current = false;
      suppressClickClearTimerRef.current = null;
    }, 450);
  }, [clearSuppressNextClick]);

  const showCollectionSortEntryToast = useCallback(() => {
    setShowSortEntryToast(true);
    if (collectionSortEntryToastTimerRef.current) {
      clearTimeout(collectionSortEntryToastTimerRef.current);
    }
    collectionSortEntryToastTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setShowSortEntryToast(false);
      collectionSortEntryToastTimerRef.current = null;
    }, 1300);
  }, [mountedRef]);

  useEffect(() => () => {
    clearCollectionSortLongPressTimer();
    clearSuppressNextClick();
    if (collectionSortEntryToastTimerRef.current) {
      clearTimeout(collectionSortEntryToastTimerRef.current);
      collectionSortEntryToastTimerRef.current = null;
    }
  }, [clearCollectionSortLongPressTimer, clearSuppressNextClick]);

  const handleFinishCollectionSortMode = useCallback(() => {
    setCollectionSortMode(false);
    setCollectionSortAnchorItemId(null);
    setShowSortEntryToast(false);
    clearCollectionSortLongPressTimer();
    clearSuppressNextClick();
    collectionSortLongPressPointerRef.current.pointerId = null;
    collectionSortAnchorRef.current = null;
  }, [clearCollectionSortLongPressTimer, clearSuppressNextClick]);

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
        // CollectionSortableGrid is lazy-loaded via Suspense; retry until mounted or budget exhausted.
        attemptCount += 1;
        if (attemptCount < maxAttempts) {
          rafId = requestAnimationFrame(applyAnchorCompensation);
          return;
        }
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

    const currentItems = backendItemsRef.current || [];
    const oldIndex = currentItems.findIndex((item) => item.id === active.id);
    const newIndex = currentItems.findIndex((item) => item.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;

    const nextOrderedItems = moveItemInArray(currentItems, oldIndex, newIndex);
    const seq = ++reorderSeqRef.current;
    // Update ref synchronously so back-to-back drags before React commit never clobber prior moves.
    backendItemsRef.current = nextOrderedItems;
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
          if (!mountedRef.current || seq !== reorderSeqRef.current) return;
          try {
            const latest = await getCollectionFavoriteItems();
            if (!mountedRef.current || seq !== reorderSeqRef.current) return;
            setBackendItems(Array.isArray(latest) ? latest : []);
          } catch (refreshError) {
            console.error('[CollectionBoard] refresh favorite items after reorder failed:', refreshError);
          }
        } finally {
          onReorderEnd?.();
        }
      });
  }, [backendItemsRef, mountedRef, onReorderEnd, onReorderStart, setBackendItems]);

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
      armSuppressNextClick();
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
    armSuppressNextClick,
    clearCollectionSortLongPressTimer,
    collectionCardRefsRef,
    collectionGridRef,
    isCollectionSortMode,
    isMiniMode,
    setActiveItemId,
    setOpenColorPickerItemId,
    showCollectionSortEntryToast,
  ]);

  return {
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
  };
}
