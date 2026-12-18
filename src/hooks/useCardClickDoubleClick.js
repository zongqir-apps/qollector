import { useCallback, useEffect, useRef } from 'react';
import {
  PREVIEW_CLICK_DELAY_MS,
  shouldIgnoreCardDoubleClickTarget,
} from '../utils/previewInteractionPolicy';

export const DOUBLE_CLICK_FALLBACK_WINDOW_MS = 450;
export const DOUBLE_CLICK_DEDUPE_WINDOW_MS = 350;

/**
 * Shared single-click (delayed preview) vs double-click (copy/auto-paste) state machine
 * for HistoryStream and CollectionBoard cards. Enforces unified interactive-sub-element
 * guards on both single-click and double-click paths so child buttons/tags/color-pickers
 * can never trigger accidental card preview or copy.
 */
export default function useCardClickDoubleClick({
  onDoubleClickAction,
  disabled = false,
}) {
  const clickTimerRef = useRef(null);
  const lastClickRef = useRef({ itemId: null, timestamp: 0 });
  const lastDoubleClickRef = useRef({ itemId: null, timestamp: 0 });

  const clearPendingClick = useCallback(() => {
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
  }, []);

  const resetClickSequence = useCallback(() => {
    clearPendingClick();
    lastClickRef.current = { itemId: null, timestamp: 0 };
  }, [clearPendingClick]);

  useEffect(() => {
    if (disabled) {
      resetClickSequence();
    }
  }, [disabled, resetClickSequence]);

  useEffect(() => () => {
    clearPendingClick();
  }, [clearPendingClick]);

  const isWithinDoubleClickDedupe = useCallback((itemId, now = Date.now()) => (
    lastDoubleClickRef.current.itemId === itemId
    && now - lastDoubleClickRef.current.timestamp <= DOUBLE_CLICK_DEDUPE_WINDOW_MS
  ), []);

  const triggerDoubleClickDeduped = useCallback((item) => {
    if (!item?.id || disabled) return false;
    const now = Date.now();
    if (isWithinDoubleClickDedupe(item.id, now)) {
      return false;
    }
    lastDoubleClickRef.current = { itemId: item.id, timestamp: now };
    onDoubleClickAction?.(item);
    return true;
  }, [disabled, isWithinDoubleClickDedupe, onDoubleClickAction]);

  const handleCardClickSequence = useCallback((item, event, options = {}) => {
    if (!item?.id) return 'ignored';
    clearPendingClick();

    // Parent-level whitelist guard: never open preview or trigger fallback double-click
    // when the click originated inside an interactive child control.
    if (shouldIgnoreCardDoubleClickTarget(event.target, event.currentTarget)) {
      lastClickRef.current = { itemId: null, timestamp: 0 };
      return 'ignored';
    }

    const now = Date.now();
    const isNativeMultiClick = !disabled && Number(event?.detail) >= 2;
    const isFallbackDoubleClick = (
      !disabled
      && lastClickRef.current.itemId === item.id
      && now - lastClickRef.current.timestamp <= DOUBLE_CLICK_FALLBACK_WINDOW_MS
    );

    if (isFallbackDoubleClick || isNativeMultiClick) {
      event.preventDefault();
      lastClickRef.current = { itemId: null, timestamp: 0 };
      options.onBeforeFallbackDoubleClick?.();
      window.getSelection()?.removeAllRanges();
      triggerDoubleClickDeduped(item);
      return 'double';
    }

    if (options.preserveTextSelection) {
      const selection = window.getSelection();
      if (selection && selection.toString().trim().length > 0) {
        lastClickRef.current = { itemId: null, timestamp: 0 };
        return 'selection';
      }
    }

    lastClickRef.current = { itemId: item.id, timestamp: now };
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      // Only open preview when no newer double-click superseded this pending single-click.
      if (isWithinDoubleClickDedupe(item.id)) {
        lastClickRef.current = { itemId: null, timestamp: 0 };
        return;
      }
      lastClickRef.current = { itemId: null, timestamp: 0 };
      options.onSingleClick?.(item);
    }, PREVIEW_CLICK_DELAY_MS);
    return 'single-scheduled';
  }, [clearPendingClick, disabled, isWithinDoubleClickDedupe, triggerDoubleClickDeduped]);

  const handleCardDoubleClickSequence = useCallback((item, event, options = {}) => {
    if (!item?.id) return false;
    if (shouldIgnoreCardDoubleClickTarget(event.target, event.currentTarget)) {
      event.stopPropagation();
      return false;
    }
    if (disabled) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    resetClickSequence();
    if (isWithinDoubleClickDedupe(item.id)) {
      return false;
    }
    options.onBeforeDoubleClick?.();
    window.getSelection()?.removeAllRanges();
    return triggerDoubleClickDeduped(item);
  }, [disabled, isWithinDoubleClickDedupe, resetClickSequence, triggerDoubleClickDeduped]);

  return {
    clearPendingClick,
    resetClickSequence,
    handleCardClickSequence,
    handleCardDoubleClickSequence,
  };
}
