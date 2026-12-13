import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { LogicalSize } from '@tauri-apps/api/dpi';
import useAppStore from '../store/useAppStore';
import {
  LAYOUT_LAST_ALL_SPLIT_WIDTH_STORAGE_KEY,
  WINDOW_MODE_STORAGE_KEY,
  WINDOW_NORMAL_SIZE_STORAGE_KEY,
} from '../constants/storageKeys';

const NORMAL_SIZE = { width: 800, height: 600 };
const MINI_SIZE = { width: 320, height: 450 };
const MINI_THRESHOLD = 450;
const PANEL_CLOSE_THRESHOLD = 350;
const WINDOW_MODE_MINI = 'mini';
const WINDOW_MODE_NORMAL = 'normal';
const LAYOUT_PRESET_STORAGE_KEY = 'qollect-layout-preset';
const LAYOUT_PRESET_WIDTHS_STORAGE_KEY = 'qollect-layout-preset-widths';
const LAYOUT_PRESET_FLOW = 'focus';
const LAYOUT_PRESET_DETAIL = 'review';
const LAYOUT_PRESET_DEFAULT = LAYOUT_PRESET_FLOW;
const VIEW_MODE_MINI = 'mini';
const VIEW_MODE_LEFT = 'left';
const VIEW_MODE_RIGHT = 'right';
const VIEW_MODE_ALL = 'all';
const LAYOUT_PRESET_DEFAULT_WIDTHS = {
  [LAYOUT_PRESET_FLOW]: 300,
  [LAYOUT_PRESET_DETAIL]: 280,
};
const LAYOUT_PRESET_LEGACY_DEFAULT_WIDTHS = {
  [LAYOUT_PRESET_FLOW]: 360,
  [LAYOUT_PRESET_DETAIL]: 340,
};

const isValidLayoutPreset = (preset) => (
  preset === LAYOUT_PRESET_FLOW
  || preset === LAYOUT_PRESET_DETAIL
);

const clampHistoryWidth = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return LAYOUT_PRESET_DEFAULT_WIDTHS[LAYOUT_PRESET_DEFAULT];
  return Math.min(Math.max(Math.round(parsed), 220), 600);
};

const normalizeLayoutPresetWidth = (preset, value) => {
  const width = clampHistoryWidth(value);
  const legacyDefault = LAYOUT_PRESET_LEGACY_DEFAULT_WIDTHS[preset];
  if (legacyDefault != null && width === legacyDefault) {
    return LAYOUT_PRESET_DEFAULT_WIDTHS[preset] ?? width;
  }
  return width;
};

const readLayoutPreset = () => {
  if (typeof window === 'undefined') return LAYOUT_PRESET_DEFAULT;
  try {
    const raw = localStorage.getItem(LAYOUT_PRESET_STORAGE_KEY);
    if (!isValidLayoutPreset(raw)) return LAYOUT_PRESET_DEFAULT;
    return raw;
  } catch (error) {
    console.warn('[LayoutPreset] read preset failed:', error);
    return LAYOUT_PRESET_DEFAULT;
  }
};

const readLayoutPresetWidths = () => {
  const defaults = { ...LAYOUT_PRESET_DEFAULT_WIDTHS };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = localStorage.getItem(LAYOUT_PRESET_WIDTHS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;
    const next = { ...defaults };
    if (parsed[LAYOUT_PRESET_FLOW] != null) {
      next[LAYOUT_PRESET_FLOW] = normalizeLayoutPresetWidth(LAYOUT_PRESET_FLOW, parsed[LAYOUT_PRESET_FLOW]);
    }
    if (parsed[LAYOUT_PRESET_DETAIL] != null) {
      next[LAYOUT_PRESET_DETAIL] = normalizeLayoutPresetWidth(LAYOUT_PRESET_DETAIL, parsed[LAYOUT_PRESET_DETAIL]);
    }
    return next;
  } catch (error) {
    console.warn('[LayoutPreset] read widths failed:', error);
    return defaults;
  }
};

const persistLayoutPreset = (preset) => {
  if (typeof window === 'undefined' || !isValidLayoutPreset(preset)) return;
  try {
    localStorage.setItem(LAYOUT_PRESET_STORAGE_KEY, preset);
  } catch (error) {
    console.warn('[LayoutPreset] persist preset failed:', error);
  }
};

const persistLayoutPresetWidths = (widths) => {
  if (typeof window === 'undefined' || !widths) return;
  try {
    localStorage.setItem(LAYOUT_PRESET_WIDTHS_STORAGE_KEY, JSON.stringify(widths));
  } catch (error) {
    console.warn('[LayoutPreset] persist widths failed:', error);
  }
};

const clampNormalWindowWidth = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return NORMAL_SIZE.width;
  return Math.min(Math.max(Math.round(parsed), 520), 2400);
};

const clampNormalWindowHeight = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return NORMAL_SIZE.height;
  return Math.min(Math.max(Math.round(parsed), 420), 1800);
};

const normalizeNormalWindowSize = (size) => ({
  width: clampNormalWindowWidth(size?.width),
  height: clampNormalWindowHeight(size?.height),
});

const readNormalWindowSize = () => {
  if (typeof window === 'undefined') return { ...NORMAL_SIZE };
  try {
    const raw = localStorage.getItem(WINDOW_NORMAL_SIZE_STORAGE_KEY);
    if (!raw) return { ...NORMAL_SIZE };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...NORMAL_SIZE };
    return normalizeNormalWindowSize(parsed);
  } catch (error) {
    console.warn('[WindowMode] read normal size failed:', error);
    return { ...NORMAL_SIZE };
  }
};

const persistNormalWindowSize = (size) => {
  if (typeof window === 'undefined' || !size) return;
  try {
    localStorage.setItem(WINDOW_NORMAL_SIZE_STORAGE_KEY, JSON.stringify(normalizeNormalWindowSize(size)));
  } catch (error) {
    console.warn('[WindowMode] persist normal size failed:', error);
  }
};

const readLastAllSplitWidth = () => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LAYOUT_LAST_ALL_SPLIT_WIDTH_STORAGE_KEY);
    if (raw == null) return null;
    return normalizeLayoutPresetWidth(LAYOUT_PRESET_DETAIL, raw);
  } catch (error) {
    console.warn('[LayoutPreset] read last split failed:', error);
    return null;
  }
};

const persistLastAllSplitWidth = (width) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LAYOUT_LAST_ALL_SPLIT_WIDTH_STORAGE_KEY, String(clampHistoryWidth(width)));
  } catch (error) {
    console.warn('[LayoutPreset] persist last split failed:', error);
  }
};

const computeInitialLeftWidth = () => {
  const preset = readLayoutPreset();
  const widths = readLayoutPresetWidths();
  const fallback = LAYOUT_PRESET_DEFAULT_WIDTHS[preset] || LAYOUT_PRESET_DEFAULT_WIDTHS[LAYOUT_PRESET_DEFAULT];
  const preferredAllWidth = preset === LAYOUT_PRESET_DETAIL ? readLastAllSplitWidth() : null;
  return clampHistoryWidth(widths[preset] ?? preferredAllWidth ?? fallback);
};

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

  const isPreviewingItem = panelMode === 'preview' && hasPreviewItem;
  const hasActivePanelContent = isPreviewingItem || panelMode === 'compare';
  const showMiniPanel = isMiniMode && hasActivePanelContent;
  const showStandalonePanel = !isMiniMode
    && !rightPanelEnabled
    && hasActivePanelContent;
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
  const previewOverlayActive = !isMiniMode
    && showHistoryStream
    && isPreviewingItem;

  const prevPanelRectRef = useRef(null);
  const prevOverlayActiveRef = useRef(previewOverlayActive);

  useEffect(() => {
    leftWidthRef.current = leftWidth;
  }, [leftWidth]);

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
  }, [previewOverlayActive]);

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
      preferredWidth
        ?? widths[preset]
        ?? LAYOUT_PRESET_DEFAULT_WIDTHS[preset]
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

      try {
        localStorage.setItem(
          WINDOW_MODE_STORAGE_KEY,
          enterMini ? WINDOW_MODE_MINI : WINDOW_MODE_NORMAL,
        );
      } catch (error) {
        console.warn('[WindowMode] persist window mode failed:', error);
      }
      setIsMiniMode(enterMini);
    } catch (error) {
      miniTransitionTargetRef.current = null;
      throw error;
    } finally {
      requestAnimationFrame(() => {
        autoMiniSwitchPendingRef.current = false;
      });
    }
  }, [getNormalWindowSize, rememberPresetWidth, setIsMiniMode]);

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
    showAppFeedback(t('feedback.mode.normal', '已恢复多功能模式'), 'info');
  }, [applyLayoutPreset, setMiniMode, showAppFeedback, t]);

  const handleSelectViewMode = useCallback((mode) => {
    viewModeSwitchQueueRef.current = viewModeSwitchQueueRef.current
      .catch(() => undefined)
      .then(() => performViewModeSwitch(mode));
  }, [performViewModeSwitch]);

  useEffect(() => {
    if (!initialWindowModeReady || isMiniMode) return undefined;

    const persistCurrentNormalSize = () => {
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
      let storedWindowMode = null;
      try {
        storedWindowMode = localStorage.getItem(WINDOW_MODE_STORAGE_KEY);
      } catch (error) {
        console.warn('[WindowMode] read window mode failed:', error);
      }
      const mode = storedWindowMode === WINDOW_MODE_NORMAL ? WINDOW_MODE_NORMAL : WINDOW_MODE_MINI;
      const enterMini = mode === WINDOW_MODE_MINI;
      const targetSize = enterMini ? MINI_SIZE : getNormalWindowSize();

      try {
        const appWindow = getCurrentWindow();
        await appWindow.setSize(new LogicalSize(targetSize.width, targetSize.height));
        if (!cancelled) {
          setIsMiniMode(enterMini);
        }
      } catch (error) {
        console.error('failed to apply initial window mode:', error);
      } finally {
        if (!cancelled) {
          setInitialWindowModeReady(true);
        }
      }
    };

    applyInitialWindowMode();

    return () => {
      cancelled = true;
    };
  }, [getNormalWindowSize, setIsMiniMode]);

  const hasAppliedInitialResizeRef = useRef(false);

  useEffect(() => {
    if (!initialWindowModeReady) return undefined;

    const handleResize = () => {
      if (useAppStore.getState().tourActive) return;
      if (autoMiniSwitchPendingRef.current) return;

      const width = window.innerWidth;
      const liveMiniMode = useAppStore.getState().isMiniMode;
      const skipPanelAutoToggle = liveMiniMode || miniTransitionTargetRef.current === true;

      if (!skipPanelAutoToggle && width <= PANEL_CLOSE_THRESHOLD && rightPanelEnabled) {
        setRightPanelBeforeMini(true);
        setRightPanelEnabled(false);
      } else if (!skipPanelAutoToggle && width > PANEL_CLOSE_THRESHOLD && rightPanelBeforeMini === true && !rightPanelEnabled) {
        setRightPanelEnabled(true);
        setRightPanelBeforeMini(null);
      }

      if (width <= MINI_THRESHOLD && !liveMiniMode) {
        setMiniMode(true).catch((error) => {
          console.error('[AutoLayout] enter mini mode failed:', error);
        });
      } else if (width > MINI_THRESHOLD && liveMiniMode) {
        setMiniMode(false, { keepCurrentSizeOnExit: true }).catch((error) => {
          console.error('[AutoLayout] exit mini mode failed:', error);
        });
      }
    };
    if (!hasAppliedInitialResizeRef.current) {
      hasAppliedInitialResizeRef.current = true;
      handleResize();
    }
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [
    initialWindowModeReady,
    isMiniMode,
    setMiniMode,
    setRightPanelBeforeMini,
    setRightPanelEnabled,
    rightPanelBeforeMini,
    rightPanelEnabled,
  ]);

  const toggleWindowAlwaysOnTop = useCallback(async () => {
    try {
      const appWindow = getCurrentWindow();
      const newState = !isAlwaysOnTop;
      await appWindow.setAlwaysOnTop(newState);
      setIsAlwaysOnTop(newState);
    } catch (error) {
      console.error(t('error.toggleWindowPinFailed', { error }));
    }
  }, [isAlwaysOnTop, setIsAlwaysOnTop, t]);

  // ========== Split-handle drag resizing ==========
  const isDraggingRef = useRef(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(0);
  const pendingDragWidthRef = useRef(null);
  const splitWidthRafRef = useRef(null);

  const applyWorkspaceSplitWidth = useCallback((width) => {
    const workspaceEl = workspaceRef.current;
    if (!(workspaceEl instanceof HTMLElement)) return;
    workspaceEl.style.setProperty('--workspace-history-split-width', `${clampHistoryWidth(width)}px`);
  }, []);

  const clearWorkspaceSplitWidth = useCallback(() => {
    const workspaceEl = workspaceRef.current;
    if (!(workspaceEl instanceof HTMLElement)) return;
    workspaceEl.style.removeProperty('--workspace-history-split-width');
  }, []);

  const flushPendingDragWidth = useCallback(() => {
    if (splitWidthRafRef.current != null) {
      cancelAnimationFrame(splitWidthRafRef.current);
      splitWidthRafRef.current = null;
    }
    if (pendingDragWidthRef.current == null) return null;
    const nextWidth = clampHistoryWidth(pendingDragWidthRef.current);
    applyWorkspaceSplitWidth(nextWidth);
    return nextWidth;
  }, [applyWorkspaceSplitWidth]);

  const scheduleDragWidthUpdate = useCallback((width) => {
    pendingDragWidthRef.current = clampHistoryWidth(width);
    if (splitWidthRafRef.current != null) return;
    splitWidthRafRef.current = requestAnimationFrame(() => {
      splitWidthRafRef.current = null;
      if (pendingDragWidthRef.current == null) return;
      applyWorkspaceSplitWidth(pendingDragWidthRef.current);
    });
  }, [applyWorkspaceSplitWidth]);

  useLayoutEffect(() => {
    if (isMiniMode || !rightPanelEnabled || !showHistoryStream) {
      clearWorkspaceSplitWidth();
      return;
    }
    applyWorkspaceSplitWidth(leftWidth);
  }, [
    applyWorkspaceSplitWidth,
    clearWorkspaceSplitWidth,
    isMiniMode,
    leftWidth,
    showHistoryStream,
    rightPanelEnabled,
  ]);

  const handleResizeStart = useCallback((e) => {
    e.preventDefault();
    isDraggingRef.current = true;
    startXRef.current = e.clientX;
    startWidthRef.current = leftWidthRef.current;
    pendingDragWidthRef.current = leftWidthRef.current;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, []);

  useEffect(() => {
    const handleMouseMove = (e) => {
      if (!isDraggingRef.current) return;
      const delta = e.clientX - startXRef.current;
      const newWidth = clampHistoryWidth(startWidthRef.current + delta);
      scheduleDragWidthUpdate(newWidth);
    };
    const handleMouseUp = () => {
      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;
      const finalWidth = flushPendingDragWidth() ?? leftWidthRef.current;
      pendingDragWidthRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      leftWidthRef.current = finalWidth;
      setLeftWidth(finalWidth);
      if (!isMiniMode && rightPanelEnabled && showHistoryStream) {
        rememberPresetWidth(layoutPreset, finalWidth);
      }
    };
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    return () => {
      if (splitWidthRafRef.current != null) {
        cancelAnimationFrame(splitWidthRafRef.current);
        splitWidthRafRef.current = null;
      }
      pendingDragWidthRef.current = null;
      isDraggingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [
    flushPendingDragWidth,
    rightPanelEnabled,
    isMiniMode,
    layoutPreset,
    rememberPresetWidth,
    scheduleDragWidthUpdate,
    showHistoryStream,
  ]);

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
