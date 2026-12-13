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
import { hasActiveModalOverlay, isEditableElement } from '../utils/domHelpers';
import useGlassOpacityWheel from '../hooks/useGlassOpacityWheel';
import useIsMounted from './hooks/useIsMounted';
import GlassIndicator from './shared/GlassIndicator';

function TitleBar({
  isAlwaysOnTop,
  onToggleAlwaysOnTop,
  onOpenQuickInput,
  isQuickInputOpen = false,
  isMiniMode,
  onSelectViewMode,
}) {
  const { t } = useTranslation();
  const hasPassword = useAppStore((s) => s.hasPassword);
  const toggleOrderLocked = useAppStore((s) => s.toggleOrderLocked);
  const lockAppState = useAppStore((s) => s.lockAppState);
  const mountedRef = useIsMounted();

  const handleLockApp = useCallback(async () => {
    try {
      const locked = await invoke('lock_app');
      if (locked) {
        lockAppState();
      }
    } catch (error) {
      console.error('Failed to lock app:', error);
    }
  }, [lockAppState]);

  const [isMaximized, setIsMaximized] = useState(false);
  const titlebarRef = useRef(null);
  const titlebarButtonsRef = useRef(null);
  const [statusRightOffset, setStatusRightOffset] = useState(18);

  const { glassOpacity, showIndicator } = useGlassOpacityWheel({
    targetRef: titlebarRef,
    enabled: true,
  });

  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('density-compact');
    root.classList.remove('density-cozy');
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
    const handleShortcut = (event) => {
      if (event.isComposing || event.nativeEvent?.isComposing) return;
      if (hasActiveModalOverlay()) return;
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
        // Ignore transient window query errors.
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

  const handleMinimize = useCallback(() => {
    void getCurrentWindow().minimize().catch((error) => {
      console.error('Failed to minimize window:', error);
    });
  }, []);

  const handleToggleMaximize = useCallback(async () => {
    const appWindow = getCurrentWindow();
    const nextMaximized = !isMaximized;
    setIsMaximized(nextMaximized);
    try {
      await appWindow.toggleMaximize();
    } catch (error) {
      console.error('Failed to toggle maximize:', error);
      if (mountedRef.current) {
        setIsMaximized(!nextMaximized);
      }
    }
  }, [isMaximized, mountedRef]);

  const handleClose = useCallback(() => {
    void getCurrentWindow().close().catch((error) => {
      console.error('Failed to close window:', error);
    });
  }, []);

  const pinTitle = isAlwaysOnTop ? t('titlebar.unpin') : t('titlebar.pin');
  const maxTitle = isMaximized ? t('titlebar.restore') : t('titlebar.maximize');

  return (
    <div ref={titlebarRef} className="titlebar">
      <div className="titlebar-drag-area" data-tauri-drag-region>
        <div className="titlebar-brand">
          <div className="titlebar-mode-cluster" data-tauri-drag-region="false">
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
        {showIndicator && !isMiniMode && <GlassIndicator opacity={glassOpacity} />}
      </div>
      <div className="titlebar-buttons" data-tauri-drag-region="false" ref={titlebarButtonsRef}>
        <div className="titlebar-btn-group">
          <button
            type="button"
            onClick={onOpenQuickInput}
            className={`titlebar-btn quick-add-btn ${isQuickInputOpen ? 'active' : ''}`}
            title={t('titlebar.quickAdd')}
            aria-label={t('titlebar.quickAdd')}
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
            type="button"
            onClick={onToggleAlwaysOnTop}
            className={`titlebar-btn pin-btn ${isAlwaysOnTop ? 'active' : ''}`}
            title={pinTitle}
            aria-label={pinTitle}
            aria-pressed={isAlwaysOnTop}
          >
            <Pin size={14} />
          </button>
          <button
            type="button"
            onClick={handleMinimize}
            className="titlebar-btn minimize-btn"
            title={t('titlebar.minimize')}
            aria-label={t('titlebar.minimize')}
          >
            <Minus size={14} />
          </button>
          {!isMiniMode && (
            <button
              type="button"
              onClick={handleToggleMaximize}
              className="titlebar-btn maximize-btn"
              title={maxTitle}
              aria-label={maxTitle}
            >
              {isMaximized ? <SquareSquare size={14} /> : <Square size={14} />}
            </button>
          )}
          <button
            type="button"
            onClick={handleClose}
            className="titlebar-btn close-btn"
            title={t('titlebar.close')}
            aria-label={t('titlebar.close')}
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default TitleBar;
