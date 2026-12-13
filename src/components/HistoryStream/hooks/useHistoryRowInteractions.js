import { useCallback, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { resolveFilenameStemForItem } from '../../../utils/filenameNaming';
import { hydrateItemIfNeeded } from '../../../store/modules/itemHydration';
import {
  PREVIEW_CLICK_DELAY_MS,
  openItemPreview,
  shouldIgnoreCardDoubleClickTarget,
} from '../../../utils/previewInteractionPolicy';

const HISTORY_DOUBLE_CLICK_FALLBACK_WINDOW_MS = 450;
const DOUBLE_CLICK_DEDUPE_WINDOW_MS = 350;

function getExternalFilePaths(item) {
  if (item.type_ === 'file' && item.content) {
    return item.content
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean);
  }

  if (item.type_ === 'image' && item.image_paths) {
    try {
      const paths = JSON.parse(item.image_paths);
      const original = paths.original || paths.raw;
      return original ? [original] : [];
    } catch {
      return [];
    }
  }

  return [];
}

function canDragTextAsFile(item) {
  return item?.type_ === 'text'
    && typeof item.content === 'string'
    && item.content.trim().length > 0;
}

export default function useHistoryRowInteractions({
  filteredItems,
  selectedItemIds,
  panelMode,
  previewItemId,
  focusedIndex,
  selectionAnchorIndexRef,
  supportsNativeExternalDrag,
  setSelectedItemIds,
  setFocusedIndex,
  setPanelMode,
  toggleSelectItem,
  clearSelection,
  handleCopyAndAutoPaste,
  switchToWorkbench,
}) {
  const clickTimerRef = useRef(null);
  const lastClickRef = useRef({ itemId: null, timestamp: 0 });
  const lastDoubleClickTriggeredRef = useRef({ itemId: null, timestamp: 0 });

  useEffect(() => () => {
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
  }, []);

  const triggerHistoryDoubleClickAction = useCallback((item) => {
    if (!item?.id) return;
    const now = Date.now();
    if (
      lastDoubleClickTriggeredRef.current.itemId === item.id
      && now - lastDoubleClickTriggeredRef.current.timestamp <= DOUBLE_CLICK_DEDUPE_WINDOW_MS
    ) {
      return;
    }
    lastDoubleClickTriggeredRef.current = { itemId: item.id, timestamp: now };
    handleCopyAndAutoPaste(item, 'history', { bypassInternalSourceProtection: true });
  }, [handleCopyAndAutoPaste]);

  const handleCardClick = useCallback((item, index, e) => {
    e.stopPropagation();
    if (typeof index !== 'number' || index < 0 || index >= filteredItems.length) return;

    if (e.shiftKey) {
      e.preventDefault();
      const anchorCandidate = selectionAnchorIndexRef.current >= 0
        ? selectionAnchorIndexRef.current
        : (focusedIndex >= 0 ? focusedIndex : index);
      const anchorIndex = Math.max(0, Math.min(filteredItems.length - 1, anchorCandidate));
      const start = Math.min(anchorIndex, index);
      const end = Math.max(anchorIndex, index);
      const rangeIds = filteredItems.slice(start, end + 1).map(candidate => candidate.id);
      if (rangeIds.length > 0) {
        setSelectedItemIds(rangeIds);
        setFocusedIndex(index);
        selectionAnchorIndexRef.current = anchorIndex;
      }
      return;
    }

    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const shouldIncludePreviewSelection =
        selectedItemIds.length === 0 &&
        panelMode === 'preview' &&
        previewItemId &&
        previewItemId !== item.id &&
        filteredItems.some(candidate => candidate.id === previewItemId);

      if (shouldIncludePreviewSelection) {
        toggleSelectItem(previewItemId);
      }
      toggleSelectItem(item.id);
      setFocusedIndex(index);
      selectionAnchorIndexRef.current = index;
      return;
    }

    if (selectedItemIds.length > 0) {
      e.preventDefault();
      toggleSelectItem(item.id);
      setFocusedIndex(index);
      selectionAnchorIndexRef.current = index;
      return;
    }

    selectionAnchorIndexRef.current = index;
    setFocusedIndex(index);
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }

    const now = Date.now();
    const isIgnoredForDoubleClick = shouldIgnoreCardDoubleClickTarget(e.target, e.currentTarget);
    const isFallbackDoubleClick = (
      !isIgnoredForDoubleClick
      && lastClickRef.current.itemId === item.id
      && now - lastClickRef.current.timestamp <= HISTORY_DOUBLE_CLICK_FALLBACK_WINDOW_MS
    );

    if (isFallbackDoubleClick) {
      e.preventDefault();
      lastClickRef.current = { itemId: null, timestamp: 0 };
      window.getSelection()?.removeAllRanges();
      triggerHistoryDoubleClickAction(item);
      return;
    }

    // Preserve single-drag partial text selection inside cards without opening preview.
    const selection = window.getSelection();
    if (selection && selection.toString().trim().length > 0) {
      lastClickRef.current = { itemId: null, timestamp: 0 };
      return;
    }

    lastClickRef.current = {
      itemId: item.id,
      timestamp: now,
    };

    clickTimerRef.current = setTimeout(() => {
      openItemPreview(setPanelMode, item);
      clickTimerRef.current = null;
    }, PREVIEW_CLICK_DELAY_MS);
  }, [
    filteredItems,
    selectionAnchorIndexRef,
    focusedIndex,
    setSelectedItemIds,
    setFocusedIndex,
    selectedItemIds.length,
    panelMode,
    previewItemId,
    toggleSelectItem,
    setPanelMode,
    triggerHistoryDoubleClickAction,
  ]);

  const handleCardDoubleClick = useCallback((item, e) => {
    const shouldIgnore = shouldIgnoreCardDoubleClickTarget(e.target, e.currentTarget);
    if (shouldIgnore) {
      e.stopPropagation();
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    lastClickRef.current = { itemId: null, timestamp: 0 };
    window.getSelection()?.removeAllRanges();
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    triggerHistoryDoubleClickAction(item);
  }, [triggerHistoryDoubleClickAction]);

  const handleStartExternalDrag = useCallback(async (item) => {
    if (!supportsNativeExternalDrag) return;

    // Suppress Qollect's own Tauri drop overlay while an OS-level drag-out session is active.
    document.documentElement.setAttribute('data-internal-drag', 'true');
    try {
      if (canDragTextAsFile(item)) {
        const fullItem = await hydrateItemIfNeeded(item);
        await invoke('start_native_text_drag', {
          content: fullItem.content || item.content,
          language: fullItem.code_language || item.code_language || null,
          filenameStem: resolveFilenameStemForItem(fullItem),
          operation: 'copy',
        });
        return;
      }

      const fullItem = await hydrateItemIfNeeded(item);
      const paths = getExternalFilePaths(fullItem);
      if (paths.length === 0) return;

      await invoke('start_native_file_drag', {
        paths,
        operation: 'copy',
      });
    } catch (error) {
      console.error('native drag out failed:', error);
    } finally {
      document.documentElement.removeAttribute('data-internal-drag');
    }
  }, [supportsNativeExternalDrag]);

  const handleStreamClick = useCallback(() => {
    if (selectedItemIds.length > 0) {
      clearSelection();
      return;
    }
    if (panelMode === 'preview') {
      switchToWorkbench();
    }
  }, [panelMode, switchToWorkbench, selectedItemIds.length, clearSelection]);

  return {
    handleCardClick,
    handleCardDoubleClick,
    handleStartExternalDrag,
    handleStreamClick,
  };
}
