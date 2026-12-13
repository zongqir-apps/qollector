import { useCallback, useEffect } from 'react';

export default function useHistoryKeyboardNavigation({
  filteredItems,
  bulkSelectableItems = filteredItems,
  focusedIndex,
  setFocusedIndex,
  isMiniMode,
  isCollectionMode = false,
  setPanelMode,
  handleCopy,
  handleCopyAndAutoPaste,
  selectedItemIds,
  historyTagShortcutEnabled,
  panelMode,
  setSelectedItemIds,
  toggleSelectItem,
  openBatchTagEditor,
  deleteSelectedItems,
  copySelectedItemsMerged,
  clearSelection,
  selectionAnchorIndexRef,
  historyGrouping,
  virtuosoRef,
  searchInputId = 'history-search-input',
  onSearchArrowDownNoResults,
  onQuickTag,
  onQuickNote,
  onToggleFavorites,
}) {
  const moveFocusedSelection = useCallback((dir) => {
    const total = filteredItems.length;
    if (total === 0) return;

    const next = focusedIndex < 0
      ? (dir === 1 ? 0 : total - 1)
      : Math.max(0, Math.min(total - 1, focusedIndex + dir));

    setFocusedIndex(next);
    virtuosoRef.current?.scrollIntoView({ index: next, behavior: 'auto', align: 'end' });

    const nextItem = filteredItems[next];
    if (!nextItem) return;

    if (!isMiniMode) {
      setPanelMode('preview', nextItem);
    }
  }, [filteredItems, focusedIndex, setFocusedIndex, isMiniMode, setPanelMode, virtuosoRef]);

  const submitFocusedSelection = useCallback(() => {
    if (focusedIndex < 0 || focusedIndex >= filteredItems.length) return false;

    const focusedItem = filteredItems[focusedIndex];
    if (focusedItem.type_ === 'image' || focusedItem.type_ === 'file') {
      handleCopy(focusedItem, 'history');
    } else {
      handleCopyAndAutoPaste(focusedItem, 'history');
    }
    return true;
  }, [focusedIndex, filteredItems, handleCopy, handleCopyAndAutoPaste]);

  const handleSearchInputKeyDown = useCallback((e) => {
    if (e.nativeEvent?.isComposing || e.isComposing) return;

    const isDownKey = e.key === 'ArrowDown' || (e.ctrlKey && (e.key === 'n' || e.key === 'j'));
    const isUpKey = e.key === 'ArrowUp' || (e.ctrlKey && (e.key === 'p' || e.key === 'k'));

    if (isDownKey || isUpKey) {
      if (isDownKey && filteredItems.length === 0) {
        const handled = onSearchArrowDownNoResults?.();
        if (handled) {
          e.preventDefault();
          return;
        }
      }
      e.preventDefault();
      moveFocusedSelection(isDownKey ? 1 : -1);
      return;
    }

    if (e.key === 'F2') {
      e.preventDefault();
      const targetItem = (focusedIndex >= 0 && focusedIndex < filteredItems.length)
        ? filteredItems[focusedIndex]
        : (filteredItems.length > 0 ? filteredItems[0] : null);
      if (targetItem && onQuickNote) {
        onQuickNote(targetItem);
      }
      return;
    }

    if (e.key === 'Enter') {
      if (submitFocusedSelection()) {
        e.preventDefault();
        return;
      }
      if (filteredItems.length > 0) {
        e.preventDefault();
        const topItem = filteredItems[0];
        if (topItem.type_ === 'image' || topItem.type_ === 'file') {
          handleCopy(topItem, 'history');
        } else {
          handleCopyAndAutoPaste(topItem, 'history');
        }
      }
    }
  }, [
    filteredItems,
    focusedIndex,
    handleCopy,
    handleCopyAndAutoPaste,
    moveFocusedSelection,
    onQuickNote,
    onSearchArrowDownNoResults,
    submitFocusedSelection,
  ]);

  const focusSearchInput = useCallback(() => {
    const input = document.getElementById(searchInputId);
    if (!input) return;
    input.focus();
    const length = input.value?.length ?? 0;
    input.setSelectionRange?.(length, length);
  }, [searchInputId]);

  useEffect(() => {
    const ACTIVE_MODAL_SELECTOR = [
      '.settings-overlay',
      '.edit-modal-overlay',
      '.edit-modal-mini-fullscreen',
      '.quick-add-floating',
      '.quick-note-overlay',
      '.share-modal-overlay',
      '.shortcut-help-overlay',
      '.quick-note-popover-portal',
      '.quick-tag-popover-portal',
      '.tour-overlay',
      '.release-notes-overlay',
      '.lock-screen',
      '[role="dialog"]',
    ].join(', ');

    const handleKeyDown = (e) => {
      if (e.defaultPrevented || e.isComposing || e.nativeEvent?.isComposing) return;
      if (typeof document !== 'undefined' && document.querySelector(ACTIVE_MODAL_SELECTOR)) return;

      const target = e.target instanceof Element ? e.target : null;
      const tag = target?.tagName;

      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;

      const PANEL_SELECTOR = '.polymorphic-panel, .workbench-panel';
      if (target?.closest(PANEL_SELECTOR) || document.activeElement?.closest?.(PANEL_SELECTOR)) return;

      const isDownKey = e.key === 'ArrowDown' || (e.ctrlKey && (e.key === 'n' || e.key === 'j'));
      const isUpKey = e.key === 'ArrowUp' || (e.ctrlKey && (e.key === 'p' || e.key === 'k'));

      if (isDownKey || isUpKey) {
        e.preventDefault();
        moveFocusedSelection(isDownKey ? 1 : -1);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === '/') {
        e.preventDefault();
        focusSearchInput();
        return;
      }

      if (!isCollectionMode && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        const groupMap = { '1': 'today', '2': 'yesterday', '3': 'last7', '4': 'older' };
        const targetGroup = groupMap[e.key];
        if (!targetGroup) return;
        const targetIndex = historyGrouping.firstIndexByGroup[targetGroup];
        if (typeof targetIndex !== 'number') return;
        virtuosoRef.current?.scrollToIndex?.({
          index: targetIndex,
          align: 'start',
          behavior: 'smooth',
        });
        setFocusedIndex(targetIndex);
        return;
      }

      if (e.key === 'Enter' && submitFocusedSelection()) {
        e.preventDefault();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
        if (bulkSelectableItems.length === 0) return;
        e.preventDefault();
        setSelectedItemIds(bulkSelectableItems.map(item => item.id));
        setFocusedIndex(0);
        selectionAnchorIndexRef.current = 0;
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 't') {
        if (!historyTagShortcutEnabled) return;
        e.preventDefault();
        if (panelMode === 'preview' && selectedItemIds.length === 0) {
          return;
        }
        if (selectedItemIds.length === 0) {
          const focusedItem = focusedIndex >= 0 && focusedIndex < filteredItems.length
            ? filteredItems[focusedIndex]
            : null;
          if (!focusedItem) return;
          toggleSelectItem(focusedItem.id);
        }
        openBatchTagEditor();
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 't') {
        const focusedItem = focusedIndex >= 0 && focusedIndex < filteredItems.length
          ? filteredItems[focusedIndex]
          : null;
        if (focusedItem && onQuickTag) {
          e.preventDefault();
          onQuickTag(focusedItem);
          return;
        }
      }

      if (e.key === 'F2') {
        const focusedItem = (focusedIndex >= 0 && focusedIndex < filteredItems.length)
          ? filteredItems[focusedIndex]
          : (filteredItems.length > 0 ? filteredItems[0] : null);
        if (focusedItem && onQuickNote) {
          e.preventDefault();
          onQuickNote(focusedItem);
          return;
        }
      }

      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (onToggleFavorites) {
          e.preventDefault();
          onToggleFavorites();
          focusSearchInput();
          return;
        }
      }

      if (selectedItemIds.length === 0 && focusedIndex < 0) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedItemIds.length > 0) {
        e.preventDefault();
        deleteSelectedItems();
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
        // Never hijack native Ctrl+C when the user has highlighted text (e.g. inside PreviewPanel)
        // or when no items are multi-selected.
        const selectedText = typeof window !== 'undefined'
          ? (window.getSelection?.()?.toString?.() || '').trim()
          : '';
        if (selectedText.length > 0 || selectedItemIds.length === 0) {
          return;
        }
        e.preventDefault();
        copySelectedItemsMerged(bulkSelectableItems);
      } else if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        clearSelection();
        setFocusedIndex(-1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedItemIds.length,
    deleteSelectedItems,
    copySelectedItemsMerged,
    clearSelection,
    historyTagShortcutEnabled,
    panelMode,
    focusedIndex,
    isCollectionMode,
    filteredItems,
    bulkSelectableItems,
    setSelectedItemIds,
    toggleSelectItem,
    openBatchTagEditor,
    moveFocusedSelection,
    submitFocusedSelection,
    setFocusedIndex,
    focusSearchInput,
    historyGrouping,
    selectionAnchorIndexRef,
    virtuosoRef,
    onQuickTag,
    onQuickNote,
    onToggleFavorites,
  ]);

  return {
    handleSearchInputKeyDown,
  };
}
