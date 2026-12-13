import { useCallback, useEffect } from 'react';
import {
  hasActiveModalOverlay,
  INTERACTIVE_CONTROL_SELECTOR,
  isEditableElement,
} from '../../../utils/domHelpers';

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
  containerRef = null,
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

    if (next === focusedIndex) return;

    setFocusedIndex(next);
    virtuosoRef.current?.scrollIntoView({ index: next, behavior: 'auto', align: 'end' });

    const nextItem = filteredItems[next];
    if (!nextItem) return;

    if (!isMiniMode) {
      setPanelMode('preview', nextItem, { allowToggle: false });
    }
  }, [filteredItems, focusedIndex, setFocusedIndex, isMiniMode, setPanelMode, virtuosoRef]);

  const copySourceChannel = isCollectionMode ? 'collection' : 'history';

  const submitFocusedSelection = useCallback(() => {
    if (focusedIndex < 0 || focusedIndex >= filteredItems.length) return false;

    const focusedItem = filteredItems[focusedIndex];
    if (focusedItem.type_ === 'image' || focusedItem.type_ === 'file') {
      handleCopy(focusedItem, copySourceChannel);
    } else {
      handleCopyAndAutoPaste(focusedItem, copySourceChannel);
    }
    return true;
  }, [focusedIndex, filteredItems, handleCopy, handleCopyAndAutoPaste, copySourceChannel]);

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
          handleCopy(topItem, copySourceChannel);
        } else {
          handleCopyAndAutoPaste(topItem, copySourceChannel);
        }
      }
    }
  }, [
    copySourceChannel,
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
    if (!(input instanceof HTMLInputElement)) return;
    input.focus();
    const length = input.value?.length ?? 0;
    input.setSelectionRange?.(length, length);
  }, [searchInputId]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.defaultPrevented || e.isComposing || e.nativeEvent?.isComposing) return;
      if (hasActiveModalOverlay()) return;

      // Bail out when the history stream container is hidden (e.g. Mini panel or standalone panel mode).
      const containerEl = containerRef?.current;
      if (containerEl instanceof HTMLElement && containerEl.offsetParent === null) {
        return;
      }

      const target = e.target instanceof Element ? e.target : null;
      if (isEditableElement(e.target)) return;

      const PANEL_SELECTOR = '.polymorphic-panel';
      if (target?.closest(PANEL_SELECTOR) || document.activeElement?.closest?.(PANEL_SELECTOR)) return;

      // Never hijack Enter/Space/Tab/Backspace when focus is inside a native interactive control
      // (buttons, links, menu items, etc.), while exempting CollectionCard's own <article role="button">
      // root so multi-select Delete/Backspace and Tab view switching work after clicking a collection card.
      const isInteractiveNonCardControl = (el) => {
        if (!(el instanceof Element)) return false;
        const match = el.closest(INTERACTIVE_CONTROL_SELECTOR);
        if (!match) return false;
        return !match.classList.contains('collection-card');
      };
      const onInteractiveControl = isInteractiveNonCardControl(target)
        || isInteractiveNonCardControl(document.activeElement);
      if (
        onInteractiveControl
        && (e.key === 'Enter' || e.key === ' ' || e.key === 'Tab' || e.key === 'Backspace' || e.key === 'Delete')
      ) {
        return;
      }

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
        if (panelMode === 'preview' && selectedItemIds.length === 0) {
          return;
        }
        if (selectedItemIds.length === 0) {
          const focusedItem = focusedIndex >= 0 && focusedIndex < filteredItems.length
            ? filteredItems[focusedIndex]
            : null;
          if (!focusedItem) return;
          e.preventDefault();
          toggleSelectItem(focusedItem.id);
        } else {
          e.preventDefault();
        }
        openBatchTagEditor();
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 't') {
        if (!historyTagShortcutEnabled) return;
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
        // When no multi-selection is active and PreviewPanel is open, yield Escape to PreviewPanel
        // so a single Escape closes preview instead of only clearing focusedIndex.
        if (selectedItemIds.length === 0 && panelMode === 'preview') {
          return;
        }
        e.preventDefault();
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
    containerRef,
    onQuickTag,
    onQuickNote,
    onToggleFavorites,
  ]);

  return {
    handleSearchInputKeyDown,
  };
}
