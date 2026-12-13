import { useLayoutEffect, useRef } from 'react';

export default function usePanelFlipAnimation(workspaceRef, previewOverlayActive) {
  const prevPanelRectRef = useRef(null);
  const prevOverlayActiveRef = useRef(previewOverlayActive);

  useLayoutEffect(() => {
    const workspaceEl = workspaceRef.current;
    if (!(workspaceEl instanceof HTMLElement)) return undefined;
    const panelEl = workspaceEl.querySelector('.polymorphic-panel');
    if (!(panelEl instanceof HTMLElement)) {
      prevPanelRectRef.current = null;
      prevOverlayActiveRef.current = previewOverlayActive;
      return undefined;
    }

    const nextRect = panelEl.getBoundingClientRect();
    const prevRect = prevPanelRectRef.current;
    const overlayStateChanged = prevOverlayActiveRef.current !== previewOverlayActive;

    prevPanelRectRef.current = nextRect;
    prevOverlayActiveRef.current = previewOverlayActive;

    if (
      !overlayStateChanged
      || !prevRect
      || prevRect.width <= 0
      || prevRect.height <= 0
      || nextRect.width <= 0
      || nextRect.height <= 0
    ) {
      return undefined;
    }

    const deltaX = prevRect.left - nextRect.left;
    const deltaY = prevRect.top - nextRect.top;
    const scaleX = prevRect.width / nextRect.width;
    const scaleY = prevRect.height / nextRect.height;
    const easing = 'var(--ease-emphasized)';
    const duration = 'var(--motion-slow)';
    let rafId = null;

    panelEl.style.willChange = 'transform, opacity';
    panelEl.style.transition = 'none';
    panelEl.style.transformOrigin = 'top left';
    panelEl.style.transform = `translate(${deltaX}px, ${deltaY}px) scale(${scaleX}, ${scaleY})`;
    panelEl.style.opacity = '0.9';

    rafId = requestAnimationFrame(() => {
      panelEl.style.transition = `transform ${duration} ${easing}, opacity ${duration} ${easing}`;
      panelEl.style.transform = 'translate(0, 0) scale(1, 1)';
      panelEl.style.opacity = '1';
    });

    const clearInlineMotionStyles = () => {
      panelEl.style.willChange = '';
      panelEl.style.transition = '';
      panelEl.style.transformOrigin = '';
      panelEl.style.transform = '';
      panelEl.style.opacity = '';
    };

    let clearTimer = 0;
    const handleTransitionEnd = (event) => {
      if (event.propertyName !== 'transform' && event.propertyName !== 'opacity') return;
      panelEl.removeEventListener('transitionend', handleTransitionEnd);
      clearTimeout(clearTimer);
      clearInlineMotionStyles();
    };

    clearTimer = window.setTimeout(() => {
      panelEl.removeEventListener('transitionend', handleTransitionEnd);
      clearInlineMotionStyles();
    }, 520);

    panelEl.addEventListener('transitionend', handleTransitionEnd);
    return () => {
      if (rafId != null) {
        cancelAnimationFrame(rafId);
      }
      clearTimeout(clearTimer);
      panelEl.removeEventListener('transitionend', handleTransitionEnd);
      clearInlineMotionStyles();
    };
  }, [workspaceRef, previewOverlayActive]);
}
