import { useCallback, useEffect, useMemo } from 'react';
import { hasActiveModalOverlay, isEditableElement } from '../../../utils/domHelpers';
import { isTextComparableItem } from '../../../utils/textDiff';

export default function useHistoryCompareActions({
  selectedItemIds,
  contextMenuItems,
  itemsById,
  openCompareModal,
  containerRef = null,
}) {
  const comparableSelectedItems = useMemo(() => {
    if (selectedItemIds.length < 2) return [];
    const selectedIdSet = new Set(selectedItemIds);
    const visibleById = new Map(contextMenuItems.map((item) => [item.id, item]));
    const fallbackById = itemsById instanceof Map ? itemsById : null;
    const orderedByVisible = contextMenuItems.filter((item) => selectedIdSet.has(item.id));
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
    return merged.filter(isTextComparableItem);
  }, [selectedItemIds, contextMenuItems, itemsById]);

  const handleCompareSelected = useCallback(() => {
    if (comparableSelectedItems.length < 2) return;
    openCompareModal(comparableSelectedItems.slice(0, 2));
  }, [comparableSelectedItems, openCompareModal]);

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

      const topTwoText = [];
      for (const candidate of contextMenuItems) {
        if (isTextComparableItem(candidate)) {
          topTwoText.push(candidate);
          if (topTwoText.length === 2) break;
        }
      }
      if (topTwoText.length < 2) return;

      event.preventDefault();
      // Place older item on left (A) and latest item on right (B) for natural old -> new diff.
      openCompareModal([topTwoText[1], topTwoText[0]]);
    };

    window.addEventListener('keydown', handleQuickCompareShortcut);
    return () => window.removeEventListener('keydown', handleQuickCompareShortcut);
  }, [containerRef, selectedItemIds.length, contextMenuItems, openCompareModal]);

  return {
    canCompareSelected: comparableSelectedItems.length >= 2,
    handleCompareSelected,
  };
}
