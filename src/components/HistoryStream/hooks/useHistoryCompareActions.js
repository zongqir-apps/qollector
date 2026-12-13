import { useCallback, useEffect, useMemo } from 'react';
import { hasActiveModalOverlay, isEditableElement } from '../../../utils/domHelpers';

const sameStringArray = (a, b) => {
  const arrA = Array.isArray(a) ? a : [];
  const arrB = Array.isArray(b) ? b : [];
  if (arrA.length !== arrB.length) return false;
  for (let i = 0; i < arrA.length; i += 1) {
    if (arrA[i] !== arrB[i]) return false;
  }
  return true;
};

export default function useHistoryCompareActions({
  selectedItemIds,
  contextMenuItems,
  itemsById,
  panelMode,
  compareCandidateIds,
  setPanelMode,
  containerRef = null,
}) {
  const effectiveCompareFeedback = null;

  const selectedItemsForCompare = useMemo(() => {
    if (selectedItemIds.length < 2) return [];
    const selectedIdSet = new Set(selectedItemIds);
    const visibleById = new Map(contextMenuItems.map((item) => [item.id, item]));
    const fallbackById = itemsById instanceof Map ? itemsById : null;
    const orderedByVisible = contextMenuItems.filter((item) => selectedIdSet.has(item.id));
    if (orderedByVisible.length === selectedItemIds.length) {
      return orderedByVisible;
    }
    const merged = [...orderedByVisible];
    const includedIds = new Set(orderedByVisible.map((item) => item.id));
    selectedItemIds.forEach((id) => {
      if (includedIds.has(id)) return;
      const item = visibleById.get(id) || fallbackById?.get(id);
      if (item) {
        merged.push(item);
        includedIds.add(id);
      }
    });
    return merged;
  }, [selectedItemIds, contextMenuItems, itemsById]);

  const selectedCompareCandidateIds = useMemo(
    () => selectedItemsForCompare.map((item) => item.id),
    [selectedItemsForCompare],
  );

  const handleCompareSelected = useCallback(() => {
    if (selectedItemsForCompare.length < 2) return;
    setPanelMode('compare', selectedItemsForCompare);
  }, [selectedItemsForCompare, setPanelMode]);

  useEffect(() => {
    if (panelMode !== 'compare') return;
    if (selectedItemsForCompare.length < 2) return;
    if (sameStringArray(selectedCompareCandidateIds, compareCandidateIds)) return;
    setPanelMode('compare', selectedItemsForCompare);
  }, [panelMode, selectedItemsForCompare, selectedCompareCandidateIds, compareCandidateIds, setPanelMode]);

  const handleQuickCompareTopVisible = useCallback((targetItems) => {
    if (!Array.isArray(targetItems) || targetItems.length < 2) return;
    setPanelMode('compare', targetItems.slice(0, 2));
  }, [setPanelMode]);

  useEffect(() => {
    const handleQuickCompareShortcut = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
      if (hasActiveModalOverlay()) return;
      const containerEl = containerRef?.current;
      if (containerEl instanceof HTMLElement && containerEl.offsetParent === null) return;
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return;
      if (isEditableElement(event.target)) return;
      // Shift+2 produces '@' (or layout variants) in event.key, so check physical Digit2 first.
      const isDigitTwo = event.code === 'Digit2' || event.key === '2' || event.key === '@';
      if (!isDigitTwo) return;
      if (selectedItemIds.length > 0) return;
      if (contextMenuItems.length < 2) return;
      event.preventDefault();
      handleQuickCompareTopVisible(contextMenuItems.slice(0, 2));
    };

    window.addEventListener('keydown', handleQuickCompareShortcut);
    return () => window.removeEventListener('keydown', handleQuickCompareShortcut);
  }, [containerRef, selectedItemIds.length, contextMenuItems, handleQuickCompareTopVisible]);

  return {
    effectiveCompareFeedback,
    canCompareSelected: selectedItemsForCompare.length >= 2,
    handleCompareSelected,
  };
}
