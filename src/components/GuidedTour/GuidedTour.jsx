import { useEffect, useState, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { LogicalSize } from '@tauri-apps/api/dpi';
import useAppStore from '../../store/useAppStore';
import { WINDOW_MODE_STORAGE_KEY } from '../../constants/storageKeys';
import { safeSetStorageItem } from '../../utils/safeStorage';
import useIsMounted from '../hooks/useIsMounted';
import useModalLayer from '../hooks/useModalLayer';
import './GuidedTour.css';

const NORMAL_SIZE = { width: 800, height: 600 };

const TOUR_STEPS = [
  { selector: '.titlebar-mini-flow-btn', placement: 'bottom', titleKey: 'tour.step2Title', descKey: 'tour.step2Desc', action: 'exitMini' },
  { selector: null, placement: 'center', titleKey: 'tour.stepShowPanelTitle', descKey: 'tour.stepShowPanelDesc', action: 'showPanel' },
  { selector: '.polymorphic-panel', placement: 'left', titleKey: 'tour.step1Title', descKey: 'tour.step1Desc' },
  { selector: '.titlebar-layout-btn', placement: 'bottom', titleKey: 'tour.step3Title', descKey: 'tour.step3Desc' },
  { selector: '.titlebar', placement: 'bottom', titleKey: 'tour.step4Title', descKey: 'tour.step4Desc' },
  { selector: '.titlebar-btn.pin-btn', placement: 'bottom', titleKey: 'tour.step5Title', descKey: 'tour.step5Desc' },
  { selector: '.titlebar-btn.quick-add-btn', placement: 'bottom', titleKey: 'tour.step6Title', descKey: 'tour.step6Desc' },
  { selector: null, placement: 'center', titleKey: 'tour.step7Title', descKey: 'tour.step7Desc' },
  { selector: null, placement: 'center', titleKey: 'tour.step8Title', descKey: 'tour.step8Desc', showSettingsCta: true },
  { selector: null, placement: 'center', titleKey: 'tour.step9Title', descKey: 'tour.step9Desc', showSettingsCta: true },
];

const SPOTLIGHT_PAD = 8;
const TOOLTIP_GAP = 14;

function getTargetRect(selector) {
  if (!selector) return null;
  const el = document.querySelector(selector);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return rect;
}

function calcTooltipPos(rect, placement, tooltipEl) {
  if (!rect || !tooltipEl) return { top: 0, left: 0 };
  const tw = tooltipEl.offsetWidth;
  const th = tooltipEl.offsetHeight;

  switch (placement) {
    case 'left':
      return {
        top: rect.top + rect.height / 2 - th / 2,
        left: rect.left - SPOTLIGHT_PAD - TOOLTIP_GAP - tw,
      };
    case 'right':
      return {
        top: rect.top + rect.height / 2 - th / 2,
        left: rect.right + SPOTLIGHT_PAD + TOOLTIP_GAP,
      };
    case 'bottom':
      return {
        top: rect.bottom + SPOTLIGHT_PAD + TOOLTIP_GAP,
        left: rect.left + rect.width / 2 - tw / 2,
      };
    case 'top':
      return {
        top: rect.top - SPOTLIGHT_PAD - TOOLTIP_GAP - th,
        left: rect.left + rect.width / 2 - tw / 2,
      };
    default:
      return { top: 0, left: 0 };
  }
}

function clampPos(pos, tooltipEl) {
  const margin = 8;
  const tw = tooltipEl?.offsetWidth || 0;
  const th = tooltipEl?.offsetHeight || 0;
  const maxTop = Math.max(margin, window.innerHeight - th - margin);
  const maxLeft = Math.max(margin, window.innerWidth - tw - margin);
  return {
    top: Math.max(margin, Math.min(pos.top, maxTop)),
    left: Math.max(margin, Math.min(pos.left, maxLeft)),
  };
}

function GuidedTour() {
  const { t } = useTranslation();
  const tourStep = useAppStore((s) => s.tourStep);
  const nextTourStep = useAppStore((s) => s.nextTourStep);
  const prevTourStep = useAppStore((s) => s.prevTourStep);
  const completeTour = useAppStore((s) => s.completeTour);
  const setShowSettings = useAppStore((s) => s.setShowSettings);
  const setIsMiniMode = useAppStore((s) => s.setIsMiniMode);
  const setRightPanelEnabled = useAppStore((s) => s.setRightPanelEnabled);
  const isMiniMode = useAppStore((s) => s.isMiniMode);

  const mountedRef = useIsMounted();
  const advancingRef = useRef(false);
  const dialogRef = useRef(null);
  const tooltipRef = useRef(null);
  const [spotlightRect, setSpotlightRect] = useState(null);
  const [tooltipPos, setTooltipPos] = useState({ top: 0, left: 0 });
  const [tooltipReady, setTooltipReady] = useState(false);
  const prevStepRef = useRef(tourStep);

  const step = TOUR_STEPS[tourStep];
  const isLastStep = tourStep === TOUR_STEPS.length - 1;
  const isCenterStep = step?.placement === 'center';

  useModalLayer({
    isOpen: Boolean(step),
    containerRef: dialogRef,
    onDismiss: completeTour,
    autoFocus: true,
    priority: 25,
  });

  const executeStepAction = useCallback(async (stepDef) => {
    if (stepDef?.action === 'exitMini') {
      try {
        const appWindow = getCurrentWindow();
        await appWindow.setSize(new LogicalSize(NORMAL_SIZE.width, NORMAL_SIZE.height));
        safeSetStorageItem(WINDOW_MODE_STORAGE_KEY, 'normal');
        if (!mountedRef.current) return;
        setIsMiniMode(false);
        setRightPanelEnabled(true);
      } catch (error) {
        console.error('failed to exit mini mode during tour:', error);
      }
    } else if (stepDef?.action === 'showPanel') {
      setRightPanelEnabled(true);
    }
  }, [mountedRef, setIsMiniMode, setRightPanelEnabled]);

  const handleNext = useCallback(async () => {
    if (advancingRef.current) return;
    advancingRef.current = true;
    try {
      const currentStepIndex = useAppStore.getState().tourStep;
      const currentStep = TOUR_STEPS[currentStepIndex];
      if (currentStep?.action) {
        await executeStepAction(currentStep);
      }
      if (!mountedRef.current || !useAppStore.getState().tourActive) return;
      if (currentStepIndex === TOUR_STEPS.length - 1) {
        completeTour();
      } else {
        nextTourStep();
      }
    } finally {
      advancingRef.current = false;
    }
  }, [completeTour, executeStepAction, mountedRef, nextTourStep]);

  const updatePositions = useCallback(() => {
    if (!step) return;
    if (isCenterStep) {
      setSpotlightRect(null);
      setTooltipReady(true);
      return;
    }
    const rect = getTargetRect(step.selector);
    if (!rect) {
      setSpotlightRect(null);
      setTooltipReady(true);
      return;
    }
    const sr = {
      top: rect.top - SPOTLIGHT_PAD,
      left: rect.left - SPOTLIGHT_PAD,
      width: rect.width + SPOTLIGHT_PAD * 2,
      height: rect.height + SPOTLIGHT_PAD * 2,
    };
    setSpotlightRect(sr);
    if (tooltipRef.current) {
      const pos = calcTooltipPos(rect, step.placement, tooltipRef.current);
      setTooltipPos(clampPos(pos, tooltipRef.current));
    }
    setTooltipReady(true);
  }, [step, isCenterStep]);

  useEffect(() => {
    const prevStep = prevStepRef.current;
    const movedBackward = tourStep < prevStep;
    prevStepRef.current = tourStep;

    if (!movedBackward) {
      if (step?.action === 'exitMini' && !useAppStore.getState().isMiniMode) {
        nextTourStep();
        return undefined;
      }
      if (step?.action === 'showPanel' && useAppStore.getState().rightPanelEnabled) {
        nextTourStep();
        return undefined;
      }
    }
    setTooltipReady(false);
    const timer = setTimeout(updatePositions, 80);
    window.addEventListener('resize', updatePositions);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', updatePositions);
    };
  }, [tourStep, step, nextTourStep, updatePositions]);

  useEffect(() => {
    if (tooltipRef.current && !isCenterStep) {
      const raf = requestAnimationFrame(updatePositions);
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [tourStep, isCenterStep, updatePositions]);

  const prevMiniModeRef = useRef(isMiniMode);
  useEffect(() => {
    const wasMini = prevMiniModeRef.current;
    prevMiniModeRef.current = isMiniMode;
    if (step?.action === 'exitMini' && wasMini && !isMiniMode) {
      nextTourStep();
    }
  }, [isMiniMode, step, nextTourStep]);

  // Arrow/Enter step navigation (Escape is handled centrally by useModalLayer)
  useEffect(() => {
    const handleKey = (e) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.nativeEvent?.isComposing) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        void handleNext();
      } else if (e.key === 'Enter') {
        const targetEl = e.target instanceof Element ? e.target : null;
        if (targetEl?.closest('button, a')) return;
        e.preventDefault();
        e.stopPropagation();
        void handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        prevTourStep();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [handleNext, prevTourStep]);

  const handleGoSettings = () => {
    completeTour();
    setTimeout(() => {
      const state = useAppStore.getState();
      if (!state.lockStatusLoaded || (state.isLocked && state.hasPassword)) return;
      setShowSettings(true, 'ai');
    }, 300);
  };

  if (!step) return null;

  const progressDots = (
    <div className="tour-progress" aria-label={t('tour.stepOf', { current: tourStep + 1, total: TOUR_STEPS.length })}>
      {TOUR_STEPS.map((_, i) => (
        <span key={i} className={`tour-progress-dot${i === tourStep ? ' active' : ''}`} />
      ))}
    </div>
  );

  const navButtons = (
    <div className="tour-nav">
      <button type="button" className="tour-nav-skip" onClick={completeTour}>{t('tour.skip')}</button>
      {progressDots}
      <div className="tour-nav-actions">
        {tourStep > 0 && (
          <button type="button" className="tour-nav-btn" onClick={prevTourStep}>{t('tour.prev')}</button>
        )}
        <button
          type="button"
          className="tour-nav-btn primary"
          onClick={() => void handleNext()}
        >
          {isLastStep ? t('tour.done') : t('tour.next')}
        </button>
      </div>
    </div>
  );

  const maskPanels = spotlightRect ? (
    <>
      <div className="tour-mask-panel" style={{ top: 0, left: 0, right: 0, height: Math.max(0, spotlightRect.top) }} />
      <div className="tour-mask-panel" style={{ top: spotlightRect.top + spotlightRect.height, left: 0, right: 0, bottom: 0 }} />
      <div className="tour-mask-panel" style={{ top: spotlightRect.top, left: 0, width: Math.max(0, spotlightRect.left), height: spotlightRect.height }} />
      <div className="tour-mask-panel" style={{ top: spotlightRect.top, left: spotlightRect.left + spotlightRect.width, right: 0, height: spotlightRect.height }} />
    </>
  ) : (
    <div className="tour-mask-panel" style={{ inset: 0 }} />
  );

  if (isCenterStep || (tooltipReady && !spotlightRect)) {
    return (
      <div className="tour-overlay" data-modal-overlay="true">
        <div className="tour-mask-panel" style={{ inset: 0 }} />
        <div
          ref={dialogRef}
          className="tour-tooltip-center"
          role="dialog"
          aria-modal="true"
          aria-label={t(step.titleKey)}
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="tour-tooltip-body">
            <div className="tour-tooltip-title">{t(step.titleKey)}</div>
            <div className="tour-tooltip-desc">{t(step.descKey)}</div>
            {step.showSettingsCta && (
              <button type="button" className="tour-go-settings-btn" onClick={handleGoSettings}>
                {t('tour.step4GoSettings')}
              </button>
            )}
            {navButtons}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="tour-overlay" data-modal-overlay="true">
      {maskPanels}
      <div
        ref={(node) => {
          tooltipRef.current = node;
          dialogRef.current = node;
        }}
        className="tour-tooltip"
        role="dialog"
        aria-modal="true"
        aria-label={t(step.titleKey)}
        tabIndex={-1}
        data-placement={step.placement}
        style={{
          top: tooltipPos.top,
          left: tooltipPos.left,
          visibility: tooltipReady ? 'visible' : 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="tour-tooltip-arrow" />
        <div className="tour-tooltip-body">
          <div className="tour-tooltip-title">{t(step.titleKey)}</div>
          <div className="tour-tooltip-desc">{t(step.descKey)}</div>
          {navButtons}
        </div>
      </div>
    </div>
  );
}

export default GuidedTour;
