import { useCallback, useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { LogicalSize } from '@tauri-apps/api/dpi';
import useAppStore from '../store/useAppStore';
import {
  LAYOUT_PRESET_DEFAULT_WIDTHS,
  LAYOUT_PRESET_DETAIL,
  LAYOUT_PRESET_FLOW,
  MINI_SIZE,
  MINI_THRESHOLD,
  PANEL_CLOSE_THRESHOLD,
  VIEW_MODE_ALL,
  VIEW_MODE_LEFT,
  VIEW_MODE_MINI,
  VIEW_MODE_RIGHT,
  WINDOW_MODE_MINI,
  clampHistoryWidth,
  computeInitialLeftWidth,
  isValidLayoutPreset,
  normalizeNormalWindowSize,
  persistLastAllSplitWidth,
  persistLayoutPreset,
  persistLayoutPresetWidths,
  persistNormalWindowSize,
  persistWindowMode,
  readLayoutPreset,
  readLayoutPresetWidths,
  readNormalWindowSize,
  readStoredWindowMode,
} from './windowLayoutStorage';
import usePanelFlipAnimation from './usePanelFlipAnimation';
import useSplitPaneDragResize from './useSplitPaneDragResize';

const AUTO_MINI_SETTLE_MS = 260;

export default function useWindowLayoutController({ t, showAppFeedback }) {
  const isAlwaysOnTop = useAppStore((s) => s.isAlwaysOnTop);
  const isMiniMode = useAppStore((s) => s.isMiniMode);
  const rightPanelEnabled = useAppStore((s) => s.rightPanelEnabled);
  const historyStreamEnabled = useAppStore((s) => s.historyStreamEnabled);
  const panelMode = useAppStore((s) => s.panelMode);
  const hasPreviewItem = useAppStore((s) => Boolean(s.previewItem));
  const setIsAlwaysOnTop = useAppStore((s) => s.setIsAlwaysOnTop);
  const setIsMiniMode = useAppStore((s) => s.setIsMiniMode);
  const setRightPanelBeforeMini = useAppStore((s) => s.setRightPanelBeforeMini);
  const rightPanelBeforeMini = useAppStore((s) => s.rightPanelBeforeMini);
  const setRightPanelEnabled = useAppStore((s) => s.setRightPanelEnabled);
  const setHistoryStreamEnabled = useAppStore((s) => s.setHistoryStreamEnabled);

  const [initialWindowModeReady, setInitialWindowModeReady] = useState(false);
  const [layoutPreset, setLayoutPreset] = useState(() => readLayoutPreset());
  const [leftWidth, setLeftWidth] = useState(() => computeInitialLeftWidth());

  const layoutPresetWidthsRef = useRef(null);
  const normalWindowSizeRef = useRef(null);
  const lastAllSplitWidthRef = useRef(null);
  const autoMiniSwitchPendingRef = useRef(false);
  const autoMiniSettleTimerRef = useRef(null);
  const leftWidthRef = useRef(leftWidth);
  const workspaceRef = useRef(null);

  const getLayoutPresetWidths = useCallback(() => {
    if (!layoutPresetWidthsRef.current) {
      layoutPresetWidthsRef.current = readLayoutPresetWidths();
    }
    return layoutPresetWidthsRef.current;
  }, []);

  const getNormalWindowSize = useCallback(() => {
    if (!normalWindowSizeRef.current) {
      normalWindowSizeRef.current = readNormalWindowSize();
    }
    return normalWindowSizeRef.current;
  }, []);

  const scheduleAutoMiniSettleRelease = useCallback(() => {
    if (autoMiniSettleTimerRef.current != null) {
      clearTimeout(autoMiniSettleTimerRef.current);
    }
    autoMiniSettleTimerRef.current = window.setTimeout(() => {
      autoMiniSwitchPendingRef.current = false;
      autoMiniSettleTimerRef.current = null;
    }, AUTO_MINI_SETTLE_MS);
  }, []);

  useEffect(() => () => {
    if (autoMiniSettleTimerRef.current != null) {
      clearTimeout(autoMiniSettleTimerRef.current);
      autoMiniSettleTimerRef.current = null;
    }
  }, []);

  const isPreviewingItem = panelMode === 'preview' && hasPreviewItem;
  const hasActivePanelContent = isPreviewingItem || panelMode === 'compare';
  const showMiniPanel = isMiniMode && hasActivePanelContent;
  const showStandalonePanel = !isMiniMode && !rightPanelEnabled && hasActivePanelContent;
  const showHistoryStream = isMiniMode
    ? !showMiniPanel
    : (!hasActivePanelContent || (
      !(panelMode === 'compare' && !rightPanelEnabled)
      && (historyStreamEnabled || !rightPanelEnabled)
    ));
  const showPanelPane = isMiniMode
    ? showMiniPanel
    : (hasActivePanelContent && (rightPanelEnabled || showStandalonePanel));
  const shouldRenderHistoryPane = true;
  const shouldRenderPanelPane = !isMiniMode || showPanelPane;
  const previewOverlayActive = !isMiniMode && showHistoryStream && isPreviewingItem;

  useEffect(() => {
    leftWidthRef.current = leftWidth;
  }, [leftWidth]);

  usePanelFlipAnimation(workspaceRef, previewOverlayActive);

  const rememberPresetWidth = useCallback((preset, width) => {
    if (!isValidLayoutPreset(preset)) return;
    const normalized = clampHistoryWidth(width);
    const widths = getLayoutPresetWidths();
    if (widths[preset] !== normalized) {
      const next = { ...widths, [preset]: normalized };
      layoutPresetWidthsRef.current = next;
      persistLayoutPresetWidths(next);
    }
    if (preset === LAYOUT_PRESET_DETAIL && lastAllSplitWidthRef.current !== normalized) {
      lastAllSplitWidthRef.current = normalized;
      persistLastAllSplitWidth(normalized);
    }
  }, [getLayoutPresetWidths]);

  const applyLayoutPreset = useCallback((preset, options = {}) => {
    if (!isValidLayoutPreset(preset)) return;
    const preferredWidth = options?.preferredWidth;

    if (rightPanelEnabled && showHistoryStream) {
      rememberPresetWidth(layoutPreset, leftWidthRef.current);
    }

    const nextShowPanel = preset !== LAYOUT_PRESET_FLOW;
    const widths = getLayoutPresetWidths();
    const targetWidth = clampHistoryWidth(
      preferredWidth ?? widths[preset] ?? LAYOUT_PRESET_DEFAULT_WIDTHS[preset],
    );

    setLayoutPreset(preset);
    persistLayoutPreset(preset);
    setRightPanelBeforeMini(null);
    setHistoryStreamEnabled(true);
    setRightPanelEnabled(nextShowPanel);
    setLeftWidth(targetWidth);
    if (preset === LAYOUT_PRESET_DETAIL) {
      rememberPresetWidth(preset, targetWidth);
    }
  }, [
    getLayoutPresetWidths,
    rightPanelEnabled,
    layoutPreset,
    rememberPresetWidth,
    setRightPanelBeforeMini,
    setRightPanelEnabled,
    setHistoryStreamEnabled,
    showHistoryStream,
  ]);

  const activeDesktopViewMode = !rightPanelEnabled
    ? VIEW_MODE_LEFT
    : (!historyStreamEnabled ? VIEW_MODE_RIGHT : VIEW_MODE_ALL);
  const activeViewMode = isMiniMode ? VIEW_MODE_MINI : activeDesktopViewMode;
  const activeDesktopViewModeRef = useRef(activeDesktopViewMode);
  const miniTransitionTargetRef = useRef(null);
  const viewModeSwitchQueueRef = useRef(Promise.resolve());

  useEffect(() => {
    activeDesktopViewModeRef.current = activeDesktopViewMode;
  }, [activeDesktopViewMode]);

  useEffect(() => {
    if (miniTransitionTargetRef.current == null) return;
    if (miniTransitionTargetRef.current === isMiniMode) {
      miniTransitionTargetRef.current = null;
    }
  }, [isMiniMode]);

  const setMiniMode = useCallback(async (enterMini, options = {}) => {
    const keepCurrentSizeOnExit = options?.keepCurrentSizeOnExit === true;
    const currentMiniMode = useAppStore.getState().isMiniMode;
    if (enterMini === currentMiniMode) return;
    miniTransitionTargetRef.current = enterMini;
    autoMiniSwitchPendingRef.current = true;

    try {
      if (enterMini) {
        const currentWidth = window.innerWidth;
        const currentHeight = window.innerHeight;
        if (currentWidth > MINI_THRESHOLD) {
          const nextNormalSize = normalizeNormalWindowSize({ width: currentWidth, height: currentHeight });
          normalWindowSizeRef.current = nextNormalSize;
          persistNormalWindowSize(nextNormalSize);
        }
        if (activeDesktopViewModeRef.current === VIEW_MODE_ALL) {
          const currentSplit = clampHistoryWidth(leftWidthRef.current);
          lastAllSplitWidthRef.current = currentSplit;
          persistLastAllSplitWidth(currentSplit);
          rememberPresetWidth(LAYOUT_PRESET_DETAIL, currentSplit);
        }
      }

      const shouldApplySize = enterMini || !keepCurrentSizeOnExit;
      if (shouldApplySize) {
        const targetSize = enterMini ? MINI_SIZE : getNormalWindowSize();
        try {
          const appWindow = getCurrentWindow();
          if (enterMini && await appWindow.isMaximized()) {
            await appWindow.unmaximize();
          }
          await appWindow.setSize(new LogicalSize(targetSize.width, targetSize.height));
        } catch (error) {
          console.warn('[WindowMode] setSize failed, fallback to state sync:', error);
        }
      }

      persistWindowMode(enterMini);
      setIsMiniMode(enterMini);
    } catch (error) {
      miniTransitionTargetRef.current = null;
      throw error;
    } finally {
      scheduleAutoMiniSettleRelease();
    }
  }, [getNormalWindowSize, rememberPresetWidth, scheduleAutoMiniSettleRelease, setIsMiniMode]);

  const enqueueWindowSwitch = useCallback((task) => {
    viewModeSwitchQueueRef.current = viewModeSwitchQueueRef.current
      .catch(() => undefined)
      .then(task)
      .catch((error) => {
        console.error('[WindowMode] queued mode switch failed:', error);
      });
  }, []);

  const performViewModeSwitch = useCallback(async (mode) => {
    const currentMiniMode = useAppStore.getState().isMiniMode;

    if (mode === VIEW_MODE_MINI) {
      if (currentMiniMode) return;
      await setMiniMode(true);
      showAppFeedback(t('feedback.mode.mini'), 'info');
      return;
    }

    if (currentMiniMode) {
      await setMiniMode(false);
    }
    applyLayoutPreset(LAYOUT_PRESET_FLOW);
    showAppFeedback(t('feedback.mode.normal'), 'info');
  }, [applyLayoutPreset, setMiniMode, showAppFeedback, t]);

  const handleSelectViewMode = useCallback((mode) => {
    enqueueWindowSwitch(() => performViewModeSwitch(mode));
  }, [enqueueWindowSwitch, performViewModeSwitch]);

  useEffect(() => {
    if (!initialWindowModeReady || isMiniMode) return undefined;

    const persistCurrentNormalSize = () => {
      if (autoMiniSwitchPendingRef.current) return;
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (width <= MINI_THRESHOLD) return;
      const normalized = normalizeNormalWindowSize({ width, height });
      const current = getNormalWindowSize();
      if (current.width === normalized.width && current.height === normalized.height) return;
      normalWindowSizeRef.current = normalized;
      persistNormalWindowSize(normalized);
    };

    persistCurrentNormalSize();
    window.addEventListener('resize', persistCurrentNormalSize);
    return () => window.removeEventListener('resize', persistCurrentNormalSize);
  }, [getNormalWindowSize, initialWindowModeReady, isMiniMode]);

  useEffect(() => {
    let cancelled = false;

    const applyInitialWindowMode = async () => {
      const enterMini = readStoredWindowMode() === WINDOW_MODE_MINI;
      const targetSize = enterMini ? MINI_SIZE : getNormalWindowSize();
      autoMiniSwitchPendingRef.current = true;

      try {
        const appWindow = getCurrentWindow();
        if (enterMini && await appWindow.isMaximized()) {
          await appWindow.unmaximize();
        }
        await appWindow.setSize(new LogicalSize(targetSize.width, targetSize.height));
      } catch (error) {
        console.error('failed to apply initial window mode:', error);
      } finally {
        if (!cancelled) {
          // Always sync initial mini mode even if setSize threw, and keep settle window armed
          // so WebView innerWidth catch-up cannot immediately bounce mini mode back to normal.
          setIsMiniMode(enterMini);
          setInitialWindowModeReady(true);
          scheduleAutoMiniSettleRelease();
        }
      }
    };

    void applyInitialWindowMode();

    return () => {
      cancelled = true;
    };
  }, [getNormalWindowSize, scheduleAutoMiniSettleRelease, setIsMiniMode]);

  useEffect(() => {
    if (!initialWindowModeReady) return undefined;

    const handleResize = () => {
      const store = useAppStore.getState();
      if (store.tourActive) return;
      if (autoMiniSwitchPendingRef.current) return;

      const width = window.innerWidth;
      const liveMiniMode = store.isMiniMode;
      const skipPanelAutoToggle = liveMiniMode || miniTransitionTargetRef.current === true;

      if (!skipPanelAutoToggle && width <= PANEL_CLOSE_THRESHOLD && rightPanelEnabled) {
        setRightPanelBeforeMini(true);
        setRightPanelEnabled(false);
      } else if (!skipPanelAutoToggle && width > PANEL_CLOSE_THRESHOLD && rightPanelBeforeMini === true && !rightPanelEnabled) {
        setRightPanelEnabled(true);
        setRightPanelBeforeMini(null);
      }

      if (width <= MINI_THRESHOLD && !liveMiniMode) {
        enqueueWindowSwitch(() => setMiniMode(true));
      } else if (width > MINI_THRESHOLD && liveMiniMode) {
        enqueueWindowSwitch(() => setMiniMode(false, { keepCurrentSizeOnExit: true }));
      }
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [
    enqueueWindowSwitch,
    initialWindowModeReady,
    rightPanelBeforeMini,
    rightPanelEnabled,
    setMiniMode,
    setRightPanelBeforeMini,
    setRightPanelEnabled,
  ]);

  const toggleWindowAlwaysOnTop = useCallback(async () => {
    try {
      const appWindow = getCurrentWindow();
      const newState = !useAppStore.getState().isAlwaysOnTop;
      await appWindow.setAlwaysOnTop(newState);
      setIsAlwaysOnTop(newState);
    } catch (error) {
      console.error(t('error.toggleWindowPinFailed', { error }));
    }
  }, [setIsAlwaysOnTop, t]);

  const { handleResizeStart } = useSplitPaneDragResize({
    workspaceRef,
    isMiniMode,
    rightPanelEnabled,
    showHistoryStream,
    leftWidth,
    setLeftWidth,
    leftWidthRef,
    layoutPreset,
    rememberPresetWidth,
  });

  return {
    workspaceRef,
    isAlwaysOnTop,
    isMiniMode,
    rightPanelEnabled,
    activeViewMode,
    showHistoryStream,
    showPanelPane,
    shouldRenderHistoryPane,
    shouldRenderPanelPane,
    previewOverlayActive,
    toggleWindowAlwaysOnTop,
    handleSelectViewMode,
    handleResizeStart,
  };
}
