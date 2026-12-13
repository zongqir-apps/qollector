import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useAppStore from '../../../store/useAppStore';

const DELETE_CONFIRM_TIMEOUT_MS = 2600;

export default function useHistoryContextMenu({
  filteredItems,
  selectedItemIds,
  selectionAnchorIndexRef,
  setSelectedItemIds,
  setFocusedIndex,
}) {
  const historyRootRef = useRef(null);
  const contextMenuRef = useRef(null);
  const deleteConfirmTimerRef = useRef(null);
  const [contextMenuState, setContextMenuState] = useState(null);

  const clearDeleteConfirmTimer = useCallback(() => {
    if (!deleteConfirmTimerRef.current) return;
    clearTimeout(deleteConfirmTimerRef.current);
    deleteConfirmTimerRef.current = null;
  }, []);

  const closeContextMenu = useCallback(() => {
    clearDeleteConfirmTimer();
    setContextMenuState(null);
  }, [clearDeleteConfirmTimer]);

  const openContextMenu = useCallback((item, index, event, scope = 'history') => {
    if (!item?.id) return;

    event.preventDefault();
    event.stopPropagation();

    const currentSelectedIds = useAppStore.getState().selectedItemIds || [];
    const isMultiContext = currentSelectedIds.length > 1 && currentSelectedIds.includes(item.id);

    if (!isMultiContext && currentSelectedIds.length > 0 && !currentSelectedIds.includes(item.id)) {
      setSelectedItemIds([item.id]);
    }

    setFocusedIndex(index);
    selectionAnchorIndexRef.current = index;
    clearDeleteConfirmTimer();

    setContextMenuState({
      item,
      x: event.clientX,
      y: event.clientY,
      scope,
      isMulti: isMultiContext,
      selectedCount: currentSelectedIds.length,
      confirmDeleteFor: null,
    });
  }, [
    setSelectedItemIds,
    setFocusedIndex,
    selectionAnchorIndexRef,
    clearDeleteConfirmTimer,
  ]);

  const armDeleteConfirm = useCallback((actionKey) => {
    if (!contextMenuState) return false;
    if (contextMenuState.confirmDeleteFor === actionKey) return true;

    clearDeleteConfirmTimer();
    setContextMenuState((prev) => {
      if (!prev) return prev;
      return { ...prev, confirmDeleteFor: actionKey };
    });

    deleteConfirmTimerRef.current = setTimeout(() => {
      setContextMenuState((prev) => {
        if (!prev || prev.confirmDeleteFor !== actionKey) return prev;
        return { ...prev, confirmDeleteFor: null };
      });
      deleteConfirmTimerRef.current = null;
    }, DELETE_CONFIRM_TIMEOUT_MS);

    return false;
  }, [contextMenuState, clearDeleteConfirmTimer]);

  const effectiveContextMenuState = useMemo(() => {
    const menuItemId = contextMenuState?.item?.id;
    if (!menuItemId) return null;
    const scope = contextMenuState?.scope || 'history';

    if (contextMenuState?.isMulti) {
      if (selectedItemIds.length < 2 || !selectedItemIds.includes(menuItemId)) {
        return null;
      }
      if (contextMenuState.selectedCount === selectedItemIds.length) {
        return contextMenuState;
      }
      return { ...contextMenuState, selectedCount: selectedItemIds.length };
    }

    // Collection board may render backend-paged items that are not guaranteed
    // to exist in HistoryStream's local memory window, so skip strict membership
    // check to avoid immediate close right after opening context menu.
    if (scope === 'collection') return contextMenuState;

    return filteredItems.some((candidate) => candidate.id === menuItemId)
      ? contextMenuState
      : null;
  }, [contextMenuState, filteredItems, selectedItemIds]);

  useEffect(() => {
    if (!effectiveContextMenuState) {
      clearDeleteConfirmTimer();
      return undefined;
    }

    let swallowClickCleanupTimer = null;
    const swallowOutsideClick = (clickEvent) => {
      clickEvent.preventDefault();
      clickEvent.stopPropagation();
      document.removeEventListener('click', swallowOutsideClick, true);
      if (swallowClickCleanupTimer != null) {
        clearTimeout(swallowClickCleanupTimer);
        swallowClickCleanupTimer = null;
      }
    };

    const handlePointerDown = (event) => {
      if (contextMenuRef.current?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      // Swallow the ensuing click from the same pointer gesture so closing the context menu
      // never falls through to select/preview an underlying card or clear multi-selection.
      document.addEventListener('click', swallowOutsideClick, true);
      swallowClickCleanupTimer = setTimeout(() => {
        document.removeEventListener('click', swallowOutsideClick, true);
        swallowClickCleanupTimer = null;
      }, 300);
      closeContextMenu();
    };

    const handleWindowResize = () => closeContextMenu();
    const handleWindowBlur = () => closeContextMenu();
    const handleEscape = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeContextMenu();
    };
    const handleScroll = (event) => {
      if (contextMenuRef.current?.contains(event.target)) return;
      closeContextMenu();
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('resize', handleWindowResize);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('keydown', handleEscape, true);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('resize', handleWindowResize);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('keydown', handleEscape, true);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [effectiveContextMenuState, clearDeleteConfirmTimer, closeContextMenu]);

  useEffect(() => () => clearDeleteConfirmTimer(), [clearDeleteConfirmTimer]);

  return {
    historyRootRef,
    contextMenuRef,
    contextMenuState: effectiveContextMenuState,
    openContextMenu,
    closeContextMenu,
    armDeleteConfirm,
  };
}
