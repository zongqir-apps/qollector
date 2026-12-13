import { useCallback, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../../../store/useAppStore';
import { resolveFilenameStemForItem } from '../../../utils/filenameNaming';
import { hydrateItemIfNeeded } from '../../../store/modules/itemHydration';
import {
  openItemPreview,
  shouldIgnoreCardDoubleClickTarget,
} from '../../../utils/previewInteractionPolicy';
import useCardClickDoubleClick from '../../../hooks/useCardClickDoubleClick';

function getExternalFilePaths(item) {
  if (item.type_ === 'file' && item.content) {
    return item.content
      .split(/\r?\n/)
      .map((s) => s.trim())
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
  selectedCount = 0,
  selectionAnchorIndexRef,
  supportsNativeExternalDrag,
  setSelectedItemIds,
  setFocusedIndex,
  setPanelMode,
  toggleSelectItem,
  clearSelection,
  handleCopyAndAutoPaste,
  closeRightPanel,
}) {
  const filteredItemsRef = useRef(filteredItems);
  useEffect(() => {
    filteredItemsRef.current = filteredItems;
  }, [filteredItems]);

  const onHistoryDoubleClickAction = useCallback((item) => {
    handleCopyAndAutoPaste(item, 'history', { bypassInternalSourceProtection: true });
  }, [handleCopyAndAutoPaste]);

  const {
    handleCardClickSequence,
    handleCardDoubleClickSequence,
  } = useCardClickDoubleClick({
    onDoubleClickAction: onHistoryDoubleClickAction,
    disabled: selectedCount > 0,
  });

  // Read transient store state via getState() and filteredItems via ref so handleCardClick
  // remains referentially stable across focus/preview/selection updates, preserving memo(HistoryVirtualRow).
  const handleCardClick = useCallback((item, index, e) => {
    e.stopPropagation();
    if (shouldIgnoreCardDoubleClickTarget(e.target, e.currentTarget)) return;
    const currentItems = filteredItemsRef.current;
    if (typeof index !== 'number' || index < 0 || index >= currentItems.length) return;

    const {
      selectedItemIds,
      panelMode,
      previewItem,
      focusedIndex,
    } = useAppStore.getState();
    const previewItemId = previewItem?.id ?? null;

    if (e.shiftKey) {
      e.preventDefault();
      const anchorCandidate = selectionAnchorIndexRef.current >= 0
        ? selectionAnchorIndexRef.current
        : (focusedIndex >= 0 ? focusedIndex : index);
      const anchorIndex = Math.max(0, Math.min(currentItems.length - 1, anchorCandidate));
      const start = Math.min(anchorIndex, index);
      const end = Math.max(anchorIndex, index);
      const rangeIds = currentItems.slice(start, end + 1).map((candidate) => candidate.id);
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
        selectedItemIds.length === 0
        && panelMode === 'preview'
        && previewItemId
        && previewItemId !== item.id
        && currentItems.some((candidate) => candidate.id === previewItemId);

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

    handleCardClickSequence(item, e, {
      preserveTextSelection: true,
      onSingleClick: (targetItem) => openItemPreview(setPanelMode, targetItem),
    });
  }, [
    selectionAnchorIndexRef,
    setSelectedItemIds,
    setFocusedIndex,
    toggleSelectItem,
    setPanelMode,
    handleCardClickSequence,
  ]);

  const handleCardDoubleClick = useCallback((item, e) => {
    handleCardDoubleClickSequence(item, e);
  }, [handleCardDoubleClickSequence]);

  const handleStartExternalDrag = useCallback(async (item) => {
    if (!supportsNativeExternalDrag) return;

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
      console.error('Native external drag failed:', error);
    } finally {
      document.documentElement.removeAttribute('data-internal-drag');
    }
  }, [supportsNativeExternalDrag]);

  const handleStreamClick = useCallback(() => {
    const { selectedItemIds, panelMode, backFromPreview } = useAppStore.getState();
    if (selectedItemIds.length > 0) {
      clearSelection();
      if (panelMode === 'compare') {
        closeRightPanel();
      }
      return;
    }
    if (panelMode === 'preview') {
      backFromPreview();
    }
  }, [clearSelection, closeRightPanel]);

  return {
    handleCardClick,
    handleCardDoubleClick,
    handleStartExternalDrag,
    handleStreamClick,
  };
}
