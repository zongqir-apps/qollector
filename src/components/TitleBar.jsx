import { useState, useEffect, useCallback, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useTranslation } from 'react-i18next';
import {
  SquarePen,
  Lock,
  Minus,
  Square,
  SquareSquare,
  X,
  Pin,
  Expand,
  Minimize2,
} from 'lucide-react';
import useAppStore from '../store/useAppStore';

const GLASS_STORAGE_KEY = 'qollect-glass-opacity';
const GLASS_OPACITY_EVENT = 'qollect:glass-opacity-changed';
const GLASS_DEFAULT = 1.0;
const GLASS_MIN = 0.05;
const GLASS_MAX = 1.0;
const GLASS_STEP = 0.03;

function applyGlassOpacity(value) {
  document.documentElement.style.setProperty('--glass-opacity', value);
}

function clampGlassOpacity(value) {
  return Math.round(Math.min(Math.max(value, GLASS_MIN), GLASS_MAX) * 100) / 100;
}

function TitleBar({
  isAlwaysOnTop,
  onToggleAlwaysOnTop,
  onOpenQuickInput,
  isQuickInputOpen = false,
  isMiniMode,
  currentViewMode,
  onSelectViewMode,
}) {
  const { t } = useTranslation();
  const panelMode = useAppStore(s => s.panelMode);
  const hasPassword = useAppStore(s => s.hasPassword);
  const toggleOrderLocked = useAppStore(s => s.toggleOrderLocked);

  const handleLockApp = useCallback(async () => {
    try {
      const locked = await invoke('lock_app');
      if (locked) {
        useAppStore.setState({ isLocked: true, hasPassword: true, lockStatusLoaded: true });
      }
    } catch (error) {
      console.error('Failed to lock app:', error);
    }
  }, []);

  const [glassOpacity, setGlassOpacity] = useState(() => {
    const raw = Number.parseFloat(localStorage.getItem(GLASS_STORAGE_KEY) || '');
    return Number.isFinite(raw) ? clampGlassOpacity(raw) : GLASS_DEFAULT;
  });
  const [showIndicator, setShowIndicator] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const hideTimerRef = useRef(null);
  const titlebarButtonsRef = useRef(null);
  const [statusRightOffset, setStatusRightOffset] = useState(18);

  useEffect(() => {
    applyGlassOpacity(glassOpacity);
    localStorage.setItem(GLASS_STORAGE_KEY, String(glassOpacity));
  }, [glassOpacity]);

  useEffect(() => {
    const handleGlassSync = (event) => {
      const nextValue = Number(event?.detail);
      if (!Number.isFinite(nextValue)) return;
      const clamped = clampGlassOpacity(nextValue);
      setGlassOpacity((prev) => (prev === clamped ? prev : clamped));
    };
    window.addEventListener(GLASS_OPACITY_EVENT, handleGlassSync);
    return () => window.removeEventListener(GLASS_OPACITY_EVENT, handleGlassSync);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('density-compact');
    root.classList.remove('density-cozy');
  }, []);

  useEffect(() => () => {
    clearTimeout(hideTimerRef.current);
  }, []);

  useEffect(() => {
    const buttonsEl = titlebarButtonsRef.current;
    if (!buttonsEl) return undefined;

    const syncStatusOffset = () => {
      const nextWidth = buttonsEl.getBoundingClientRect().width;
      setStatusRightOffset(Math.ceil(nextWidth) + 18);
    };

    syncStatusOffset();

    if (typeof ResizeObserver !== 'function') {
      window.addEventListener('resize', syncStatusOffset);
      return () => window.removeEventListener('resize', syncStatusOffset);
    }

    const observer = new ResizeObserver(() => {
      syncStatusOffset();
    });
    observer.observe(buttonsEl);
    window.addEventListener('resize', syncStatusOffset);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', syncStatusOffset);
    };
  }, [isMiniMode]);

  useEffect(() => {
    const isEditableElement = (target) => {
      if (!(target instanceof HTMLElement)) return false;
      const tagName = target.tagName;
      if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') return true;
      if (target.isContentEditable) return true;
      return Boolean(target.closest('[contenteditable="true"]'));
    };

    const handleShortcut = (event) => {
      if (isEditableElement(event.target)) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        toggleOrderLocked();
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (!event.shiftKey && key === 'm') {
        event.preventDefault();
        onSelectViewMode?.(isMiniMode ? 'restore' : 'mini');
      }
    };

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [isMiniMode, onSelectViewMode, toggleOrderLocked]);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    let disposed = false;
    let unlistenResize = null;

    const syncMaximizeState = async () => {
      try {
        const maximized = await appWindow.isMaximized();
        if (!disposed) {
          setIsMaximized(maximized);
        }
      } catch {
      }
    };

    void syncMaximizeState();
    appWindow.onResized(() => {
      void syncMaximizeState();
    }).then((unlisten) => {
      if (disposed) {
        if (typeof unlisten === 'function') unlisten();
        return;
      }
      unlistenResize = unlisten;
    }).catch(() => {
      unlistenResize = null;
    });

    return () => {
      disposed = true;
      if (typeof unlistenResize === 'function') {
        unlistenResize();
      }
    };
  }, []);

  const handleWheel = useCallback((e) => {
    e.preventDefault();
    setGlassOpacity(prev => {
      const delta = e.deltaY > 0 ? -GLASS_STEP : GLASS_STEP;
      const next = clampGlassOpacity(prev + delta);
      window.dispatchEvent(new CustomEvent(GLASS_OPACITY_EVENT, { detail: next }));
      return next;
    });
    setShowIndicator(true);
    clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => setShowIndicator(false), 800);
  }, []);

  const modeBadgeText = (!isMiniMode && panelMode === 'timeline')
    ? t('titlebar.modeTimeline')
    : null;

  return (
    <div className="titlebar" onWheel={handleWheel}>
      <div className="titlebar-drag-area" data-tauri-drag-region>
        <div className="titlebar-brand">
          <div className="titlebar-mode-cluster" data-tauri-drag-region="false">
            {modeBadgeText && (
              <span className={`titlebar-mode-pill ${isMiniMode ? 'mini' : 'normal'}`}>
                {modeBadgeText}
              </span>
            )}
            {isMiniMode && (
              <button
                type="button"
                className="titlebar-mini-flow-btn"
                onClick={() => onSelectViewMode?.('restore')}
                title={t('titlebar.exitMiniRestore')}
                aria-label={t('titlebar.exitMiniRestore')}
                data-tauri-drag-region="false"
              >
                <Expand size={13} strokeWidth={1.9} />
              </button>
            )}
            {!isMiniMode && (
              <div className="titlebar-layout-presets" role="group" aria-label={t('titlebar.layoutPresetGroup')}>
                <button
                  type="button"
                  onClick={() => onSelectViewMode?.('mini')}
                  className="titlebar-layout-btn"
                  title={t('titlebar.layoutMiniShortcut')}
                  aria-label={t('titlebar.layoutMiniShortcut')}
                  data-tauri-drag-region="false"
                >
                  <Minimize2 size={13} />
                </button>
              </div>
            )}
          </div>
        </div>
        <div data-tauri-drag-region className="titlebar-drag-hitbox" aria-hidden="true" />
      </div>
      <div
        className={`titlebar-status-group ${showIndicator && !isMiniMode ? 'visible' : ''}`}
        data-tauri-drag-region
        style={{ '--titlebar-status-right': `${statusRightOffset}px` }}
      >
        {showIndicator && !isMiniMode && (
          <div className="glass-indicator">
            <div className="glass-indicator-track">
              <div
                className="glass-indicator-fill"
                style={{ width: `${((glassOpacity - GLASS_MIN) / (GLASS_MAX - GLASS_MIN)) * 100}%` }}
              />
            </div>
            <span className="glass-indicator-value">{Math.round(glassOpacity * 100)}%</span>
          </div>
        )}
      </div>
      <div className="titlebar-buttons" data-tauri-drag-region="false" ref={titlebarButtonsRef}>
        <div className="titlebar-btn-group">
          <button
            onClick={onOpenQuickInput}
            className={`titlebar-btn quick-add-btn ${isQuickInputOpen ? 'active' : ''}`}
            title={t('titlebar.quickAdd')}
          >
            <SquarePen size={14} />
          </button>
          {hasPassword && (
            <button
              type="button"
              onClick={handleLockApp}
              className="titlebar-btn lock-app-btn"
              title={t('titlebar.lockApp')}
              aria-label={t('titlebar.lockApp')}
            >
              <Lock size={13} />
            </button>
          )}
        </div>
        <span className="titlebar-btn-divider" aria-hidden="true" />

        <div className="titlebar-btn-group titlebar-btn-group-window">
          <button
            onClick={onToggleAlwaysOnTop}
            className={`titlebar-btn pin-btn ${isAlwaysOnTop ? 'active' : ''}`}
            title={isAlwaysOnTop ? t('titlebar.unpin') : t('titlebar.pin')}
          >
            <Pin size={14} />
          </button>
          <button
            onClick={async () => {
              const appWindow = getCurrentWindow();
              await appWindow.minimize();
            }}
            className="titlebar-btn minimize-btn"
            title={t('titlebar.minimize')}
          >
            <Minus size={14} />
          </button>
          {!isMiniMode && (
            <button
              onClick={async () => {
                const appWindow = getCurrentWindow();
                const nextMaximized = !isMaximized;
                setIsMaximized(nextMaximized);
                try {
                  await appWindow.toggleMaximize();
                } catch {
                  setIsMaximized(!nextMaximized);
                }
              }}
              className="titlebar-btn maximize-btn"
              title={isMaximized ? t('titlebar.restore') : t('titlebar.maximize')}
            >
              {isMaximized ? <SquareSquare size={14} /> : <Square size={14} />}
            </button>
          )}
          <button
            onClick={async () => {
              const appWindow = getCurrentWindow();
              await appWindow.close();
            }}
            className="titlebar-btn close-btn"
            title={t('titlebar.close')}
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default TitleBar;
