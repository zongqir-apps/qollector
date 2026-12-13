import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../../../store/useAppStore';
import { QUICK_INPUT_SOURCE } from '../../../utils/sourceConstants';

export default function useHistoryQuickAdd({
  t,
  searchQuery,
  debouncedSearchQuery,
  isBackendSearchPending,
  isSearching = false,
  emptyDiagnosticMode,
  loadItems,
  setSearchQuery,
  setFocusedIndex,
  focusSearchInput,
}) {
  const quickAddFeedbackTimerRef = useRef(null);
  const focusRafRef = useRef(null);
  const mountedRef = useRef(true);
  const addFromSearchButtonRef = useRef(null);
  const addToHistoryFromSearchButtonRef = useRef(null);
  const quickAddPendingRef = useRef(false);
  const quickAddUndoPendingRef = useRef(false);

  const [quickAddFeedback, setQuickAddFeedback] = useState(null);
  const [quickAddPending, setQuickAddPending] = useState(false);
  const [quickAddMode, setQuickAddMode] = useState(null);
  const [quickAddUndoPending, setQuickAddUndoPending] = useState(false);

  useEffect(() => {
    quickAddPendingRef.current = quickAddPending;
  }, [quickAddPending]);

  useEffect(() => {
    quickAddUndoPendingRef.current = quickAddUndoPending;
  }, [quickAddUndoPending]);

  const clearQuickAddFeedbackTimer = useCallback(() => {
    if (!quickAddFeedbackTimerRef.current) return;
    clearTimeout(quickAddFeedbackTimerRef.current);
    quickAddFeedbackTimerRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearQuickAddFeedbackTimer();
      if (focusRafRef.current != null) {
        cancelAnimationFrame(focusRafRef.current);
        focusRafRef.current = null;
      }
    };
  }, [clearQuickAddFeedbackTimer]);

  const showQuickAddFeedback = useCallback((payload, duration = 2200) => {
    if (!mountedRef.current) return;
    clearQuickAddFeedbackTimer();
    setQuickAddFeedback(payload);
    if (duration <= 0) return;
    quickAddFeedbackTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setQuickAddFeedback(null);
      quickAddFeedbackTimerRef.current = null;
    }, duration);
  }, [clearQuickAddFeedbackTimer]);

  const scheduleFocusSearchInput = useCallback(() => {
    if (focusRafRef.current != null) {
      cancelAnimationFrame(focusRafRef.current);
    }
    focusRafRef.current = requestAnimationFrame(() => {
      focusRafRef.current = null;
      if (mountedRef.current) focusSearchInput();
    });
  }, [focusSearchInput]);

  const addFromSearchQuery = useMemo(
    () => debouncedSearchQuery.trim(),
    [debouncedSearchQuery],
  );

  const canAddFromSearch = !isBackendSearchPending
    && !isSearching
    && emptyDiagnosticMode === 'search-empty'
    && addFromSearchQuery.length > 0
    && searchQuery.trim() === addFromSearchQuery;

  const focusAddFromSearchButton = useCallback(() => {
    if (!canAddFromSearch) return false;
    addFromSearchButtonRef.current?.focus();
    return Boolean(addFromSearchButtonRef.current);
  }, [canAddFromSearch]);

  const addSearchQuery = useCallback(async ({ autoFavorite, mode, successMessage }) => {
    const content = addFromSearchQuery.trim();
    if (!content || quickAddPendingRef.current) return;

    quickAddPendingRef.current = true;
    setQuickAddPending(true);
    setQuickAddMode(mode);
    clearQuickAddFeedbackTimer();
    try {
      const itemId = await invoke('add_clipboard_item_manual', {
        content,
        contentType: 'text',
        source: QUICK_INPUT_SOURCE,
        autoFavorite,
      });

      if (!itemId) {
        throw new Error('new item missing id');
      }

      await loadItems();
      setSearchQuery('');
      useAppStore.getState().setDebouncedSearchQuery('');
      setFocusedIndex(-1);

      showQuickAddFeedback({
        type: 'success',
        message: successMessage,
        detail: '',
        itemId,
        undoable: true,
      }, 5000);

      scheduleFocusSearchInput();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error || '');
      showQuickAddFeedback({
        type: 'error',
        message: t('quickInput.failed', { error: message || t('item.unknown') }),
        detail: '',
        itemId: null,
        undoable: false,
      }, 2600);
    } finally {
      quickAddPendingRef.current = false;
      if (mountedRef.current) {
        setQuickAddPending(false);
        setQuickAddMode(null);
      }
    }
  }, [
    addFromSearchQuery,
    clearQuickAddFeedbackTimer,
    loadItems,
    scheduleFocusSearchInput,
    setFocusedIndex,
    setSearchQuery,
    showQuickAddFeedback,
    t,
  ]);

  const addSearchQueryToFavorites = useCallback(() => (
    addSearchQuery({
      autoFavorite: true,
      mode: 'favorite',
      successMessage: t('search.empty.addedToFavorites'),
    })
  ), [addSearchQuery, t]);

  const addSearchQueryToHistory = useCallback(() => (
    addSearchQuery({
      autoFavorite: false,
      mode: 'history',
      successMessage: t('search.empty.addedToHistory'),
    })
  ), [addSearchQuery, t]);

  const quickAddUndoItemId = quickAddFeedback?.itemId || null;

  const handleUndoAddFromSearch = useCallback(async () => {
    const itemId = quickAddUndoItemId;
    if (!itemId || quickAddUndoPendingRef.current) return;

    quickAddUndoPendingRef.current = true;
    setQuickAddUndoPending(true);
    clearQuickAddFeedbackTimer();
    try {
      const deleted = await useAppStore.getState().deleteItem({ id: itemId });
      if (!deleted) {
        throw new Error(t('item.unknown'));
      }
      showQuickAddFeedback({
        type: 'info',
        message: t('search.empty.undoAddSuccess'),
        detail: '',
        itemId: null,
        undoable: false,
      }, 1800);
      scheduleFocusSearchInput();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error || '');
      showQuickAddFeedback({
        type: 'error',
        message: t('search.empty.undoAddFailed', { error: message || t('item.unknown') }),
        detail: '',
        itemId: null,
        undoable: false,
      }, 2600);
    } finally {
      quickAddUndoPendingRef.current = false;
      if (mountedRef.current) {
        setQuickAddUndoPending(false);
      }
    }
  }, [
    clearQuickAddFeedbackTimer,
    quickAddUndoItemId,
    scheduleFocusSearchInput,
    showQuickAddFeedback,
    t,
  ]);

  const handleAddFromSearchActionKeyDown = useCallback((event) => {
    const actionButtons = [
      addFromSearchButtonRef.current,
      addToHistoryFromSearchButtonRef.current,
    ].filter((button) => button && !button.disabled);
    const currentIndex = actionButtons.findIndex((button) => button === event.currentTarget);

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      if (currentIndex > 0) {
        actionButtons[currentIndex - 1]?.focus();
        return;
      }
      focusSearchInput();
      return;
    }

    if (event.key === 'ArrowDown') {
      if (currentIndex > -1 && currentIndex < actionButtons.length - 1) {
        event.preventDefault();
        event.stopPropagation();
        actionButtons[currentIndex + 1]?.focus();
      }
      return;
    }

    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && actionButtons.length > 1) {
      if (currentIndex === -1) return;
      const nextIndex = event.key === 'ArrowRight'
        ? (currentIndex + 1) % actionButtons.length
        : (currentIndex - 1 + actionButtons.length) % actionButtons.length;
      event.preventDefault();
      event.stopPropagation();
      actionButtons[nextIndex]?.focus();
    }
  }, [focusSearchInput]);

  return {
    addFromSearchButtonRef,
    addToHistoryFromSearchButtonRef,
    addFromSearchQuery,
    canAddFromSearch,
    quickAddFeedback,
    quickAddPending,
    quickAddMode,
    quickAddUndoPending,
    showQuickAddFeedback,
    focusAddFromSearchButton,
    addSearchQueryToFavorites,
    addSearchQueryToHistory,
    handleUndoAddFromSearch,
    handleAddFromSearchActionKeyDown,
  };
}
