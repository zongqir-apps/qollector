import { useEffect, useRef } from 'react';
import {
  isTopModalLayer,
  registerModalLayer,
} from '../shared/modalStack';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const getFocusableElements = (container) => {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => {
    if (!(el instanceof HTMLElement)) return false;
    if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle?.(el);
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    return el.offsetParent !== null || style?.position === 'fixed';
  });
};

/**
 * Unified modal lifecycle hook:
 * - Registers on the global LIFO Escape stack (topmost modal always wins).
 * - Traps Tab / Shift+Tab focus inside `containerRef` while topmost.
 * - Restores focus to the previously focused element on close/unmount.
 * @param {{
 *   isOpen?: boolean,
 *   containerRef?: { current: HTMLElement | null } | null,
 *   onDismiss?: (event?: any) => void,
 *   canDismiss?: boolean | (() => boolean),
 *   initialFocusRef?: { current: HTMLElement | null } | null,
 *   autoFocus?: boolean,
 *   trapFocus?: boolean,
 *   restoreFocus?: boolean,
 *   priority?: number,
 * }} [options]
 */
function useModalLayer({
  isOpen = true,
  containerRef = null,
  onDismiss = undefined,
  canDismiss = true,
  initialFocusRef = null,
  autoFocus = false,
  trapFocus = true,
  restoreFocus = true,
  priority = 0,
} = {}) {
  const onDismissRef = useRef(onDismiss);
  const canDismissRef = useRef(canDismiss);
  const layerHandleRef = useRef(null);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    canDismissRef.current = canDismiss;
  }, [canDismiss]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const previouslyFocused = restoreFocus && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    const handle = registerModalLayer({
      priority,
      onDismiss: (event) => onDismissRef.current?.(event),
      canDismiss: () => (
        typeof canDismissRef.current === 'function'
          ? Boolean(canDismissRef.current())
          : canDismissRef.current !== false
      ),
    });
    layerHandleRef.current = handle;

    let focusRaf = null;
    if (autoFocus) {
      focusRaf = requestAnimationFrame(() => {
        const preferred = initialFocusRef?.current;
        if (preferred && typeof preferred.focus === 'function') {
          preferred.focus();
          return;
        }
        const container = containerRef?.current;
        if (!container) return;
        const focusables = getFocusableElements(container);
        if (focusables.length > 0) {
          focusables[0].focus();
        } else if (typeof container.focus === 'function') {
          container.focus();
        }
      });
    }

    const handleTabKeyDown = (event) => {
      if (!trapFocus || event.key !== 'Tab') return;
      if (!isTopModalLayer(handle.id)) return;
      const container = containerRef?.current;
      if (!container) return;

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus?.();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (event.shiftKey) {
        if (!container.contains(active) || active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!container.contains(active) || active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    if (trapFocus) {
      window.addEventListener('keydown', handleTabKeyDown, true);
    }

    return () => {
      if (focusRaf != null) cancelAnimationFrame(focusRaf);
      if (trapFocus) {
        window.removeEventListener('keydown', handleTabKeyDown, true);
      }
      handle.unregister();
      if (layerHandleRef.current === handle) {
        layerHandleRef.current = null;
      }
      if (
        restoreFocus
        && previouslyFocused
        && previouslyFocused.isConnected
        && typeof previouslyFocused.focus === 'function'
        && (!document.activeElement || document.activeElement === document.body)
      ) {
        try {
          previouslyFocused.focus({ preventScroll: true });
        } catch {
          previouslyFocused.focus();
        }
      }
    };
  }, [autoFocus, containerRef, initialFocusRef, isOpen, priority, restoreFocus, trapFocus]);
}

export default useModalLayer;
