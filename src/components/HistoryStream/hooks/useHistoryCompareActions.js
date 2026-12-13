import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  t,
  selectedItemIds,
  contextMenuItems,
  itemsById,
  panelMode,
  compareCandidateIds,
  rightPanelEnabled,
  setRightPanelEnabled,
  setPanelMode,
}) {
  const compareFeedbackTimerRef = useRef(null);
  const [compareFeedback, setCompareFeedback] = useState(null);

  const effectiveCompareFeedback = selectedItemIds.length > 0 ? compareFeedback : null;

  const showCompareFeedback = useCallback((type, text) => {
    setCompareFeedback({ type, text });
    if (compareFeedbackTimerRef.current) clearTimeout(compareFeedbackTimerRef.current);
    compareFeedbackTimerRef.current = setTimeout(() => {
      setCompareFeedback(null);
      compareFeedbackTimerRef.current = null;
    }, 1800);
  }, []);

  useEffect(() => () => {
    if (compareFeedbackTimerRef.current) {
      clearTimeout(compareFeedbackTimerRef.current);
      compareFeedbackTimerRef.current = null;
    }
  }, []);

  const selectedItemsForCompare = useMemo(() => {
    if (selectedItemIds.length < 2) return [];
    const selectedIdSet = new Set(selectedItemIds);
    const orderedByVisible = contextMenuItems.filter((item) => selectedIdSet.has(item.id));
    if (orderedByVisible.length >= 2) return orderedByVisible;

    const fallbackById = itemsById instanceof Map ? itemsById : null;
    return selectedItemIds
      .map((id) => fallbackById?.get(id))
      .filter(Boolean);
  }, [selectedItemIds, contextMenuItems, itemsById]);

  const selectedCompareCandidateIds = useMemo(
    () => selectedItemsForCompare.map((item) => item.id),
    [selectedItemsForCompare],
  );

  const handleCompareSelected = useCallback(() => {
    if (selectedItemsForCompare.length < 2) return;
    if (!rightPanelEnabled) {
      setRightPanelEnabled(true);
      showCompareFeedback('success', t('panel.comparePanelAutoOpened'));
    }
    setPanelMode('compare', selectedItemsForCompare);
  }, [selectedItemsForCompare, rightPanelEnabled, setRightPanelEnabled, showCompareFeedback, t, setPanelMode]);

  useEffect(() => {
    if (panelMode !== 'compare') return;
    if (selectedItemsForCompare.length < 2) return;
    if (sameStringArray(selectedCompareCandidateIds, compareCandidateIds)) return;
    setPanelMode('compare', selectedItemsForCompare);
  }, [panelMode, selectedItemsForCompare, selectedCompareCandidateIds, compareCandidateIds, setPanelMode]);

  const handleQuickCompareTopVisible = useCallback((targetItems) => {
    if (!Array.isArray(targetItems) || targetItems.length < 2) return;
    if (!rightPanelEnabled) {
      setRightPanelEnabled(true);
      showCompareFeedback('success', t('panel.comparePanelAutoOpened'));
    }
    setPanelMode('compare', targetItems.slice(0, 2));
  }, [rightPanelEnabled, setRightPanelEnabled, showCompareFeedback, t, setPanelMode]);

  useEffect(() => {
    const handleQuickCompareShortcut = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
      if (hasActiveModalOverlay()) return;
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return;
      if (isEditableElement(event.target)) return;
      if (event.key !== '2') return;
      if (selectedItemIds.length > 0) return;
      if (contextMenuItems.length < 2) return;
      event.preventDefault();
      handleQuickCompareTopVisible(contextMenuItems.slice(0, 2));
    };

    window.addEventListener('keydown', handleQuickCompareShortcut);
    return () => window.removeEventListener('keydown', handleQuickCompareShortcut);
  }, [selectedItemIds.length, contextMenuItems, handleQuickCompareTopVisible]);

  return {
    effectiveCompareFeedback,
    canCompareSelected: selectedItemsForCompare.length >= 2,
    handleCompareSelected,
  };
}
