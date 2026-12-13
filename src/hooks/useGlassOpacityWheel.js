import { useEffect, useRef, useState } from 'react';
import {
  GLASS_OPACITY_EVENT,
  GLASS_STEP,
  applyGlassOpacity,
  broadcastGlassOpacity,
  clampGlassOpacity,
  persistGlassOpacity,
  readStoredGlassOpacity,
} from '../utils/glassOpacity';

/**
 * Shared glass opacity wheel gesture + cross-component sync hook
 * used by TitleBar and QuickNoteOverlay.
 * @param {{
 *   targetRef?: { current: HTMLElement | null } | null,
 *   enabled?: boolean,
 *   shouldIgnoreTarget?: ((target: EventTarget | null, event: WheelEvent) => boolean) | null,
 *   indicatorDurationMs?: number,
 * }} [options]
 */
function useGlassOpacityWheel({
  targetRef = null,
  enabled = true,
  shouldIgnoreTarget = null,
  indicatorDurationMs = 800,
} = {}) {
  const [glassOpacity, setGlassOpacity] = useState(() => readStoredGlassOpacity());
  const [showIndicator, setShowIndicator] = useState(false);
  const glassOpacityRef = useRef(glassOpacity);
  const hideTimerRef = useRef(null);
  const shouldIgnoreRef = useRef(shouldIgnoreTarget);

  useEffect(() => {
    shouldIgnoreRef.current = shouldIgnoreTarget;
  }, [shouldIgnoreTarget]);

  useEffect(() => {
    glassOpacityRef.current = glassOpacity;
    applyGlassOpacity(glassOpacity);
    persistGlassOpacity(glassOpacity);
  }, [glassOpacity]);

  useEffect(() => {
    const handleGlassSync = (event) => {
      const nextValue = Number(event?.detail);
      if (!Number.isFinite(nextValue)) return;
      const clamped = clampGlassOpacity(nextValue);
      glassOpacityRef.current = clamped;
      setGlassOpacity((prev) => (prev === clamped ? prev : clamped));
    };
    window.addEventListener(GLASS_OPACITY_EVENT, handleGlassSync);
    return () => window.removeEventListener(GLASS_OPACITY_EVENT, handleGlassSync);
  }, []);

  useEffect(() => () => {
    if (hideTimerRef.current != null) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const el = targetRef?.current;
    if (!el) return undefined;

    const handleWheel = (event) => {
      if (typeof shouldIgnoreRef.current === 'function' && shouldIgnoreRef.current(event.target, event)) {
        return;
      }
      event.preventDefault();
      const delta = event.deltaY > 0 ? -GLASS_STEP : GLASS_STEP;
      const next = clampGlassOpacity(glassOpacityRef.current + delta);
      glassOpacityRef.current = next;
      setGlassOpacity(next);
      broadcastGlassOpacity(next);
      setShowIndicator(true);
      if (hideTimerRef.current != null) {
        clearTimeout(hideTimerRef.current);
      }
      hideTimerRef.current = setTimeout(() => {
        hideTimerRef.current = null;
        setShowIndicator(false);
      }, indicatorDurationMs);
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [enabled, indicatorDurationMs, targetRef]);

  return { glassOpacity, showIndicator };
}

export default useGlassOpacityWheel;
