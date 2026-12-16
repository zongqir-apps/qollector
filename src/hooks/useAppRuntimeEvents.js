import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../store/useAppStore';
import { prewarmCodeLanguageDetection } from '../services/codeDetectionService';
import { QUICK_NOTE_SAVED_EVENT } from '../services/quickNoteService';
import { hasActiveModalOverlay, isEditableElement } from '../utils/domHelpers';
import { safeGetStorageItem } from '../utils/safeStorage';
import { TOUR_COMPLETED_STORAGE_KEY } from '../constants/storageKeys';

export default function useAppRuntimeEvents({
  t,
  i18n,
  showAppFeedback,
  showShortcutHelp = false,
  setShowShortcutHelp,
}) {
  const loadItems = useAppStore((s) => s.loadItems);
  const syncItemsIfStale = useAppStore((s) => s.syncItemsIfStale);
  const loadConfigs = useAppStore((s) => s.loadConfigs);
  const setShowSettings = useAppStore((s) => s.setShowSettings);
  const lockAppState = useAppStore((s) => s.lockAppState);
  const startTour = useAppStore((s) => s.startTour);
  const checkForUpdate = useAppStore((s) => s.checkForUpdate);
  const isOrderLocked = useAppStore((s) => s.isOrderLocked);

  useEffect(() => {
    let disposed = false;
    if (import.meta.env.DEV) {
      console.log('[Perf:App] Init useEffect START at', performance.now().toFixed(1), 'ms');
      console.log('[Perf:App] Calling loadConfigs() at', performance.now().toFixed(1), 'ms');
    }
    loadConfigs({ applyStartupView: true })
      .then((result) => {
        if (disposed || result?.stale || result?.locked) return;
        if (import.meta.env.DEV) {
          console.log('[Perf:App] Calling loadItems() at', performance.now().toFixed(1), 'ms');
        }
        void loadItems();
      })
      .catch((error) => {
        console.error('[Startup:frontend] initial loadConfigs failed:', error);
      });

    let prewarmTimer = null;
    let idleHandle = null;
    const warmup = () => {
      if (disposed) return;
      prewarmCodeLanguageDetection();
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      idleHandle = window.requestIdleCallback(warmup, { timeout: 1200 });
    } else {
      prewarmTimer = window.setTimeout(warmup, 250);
    }

    const isAppLocked = () => {
      const state = useAppStore.getState();
      return !state.lockStatusLoaded || (state.isLocked && state.hasPassword);
    };

    const activeUnlisteners = [];
    const registerTauriListener = (eventName, handler) => {
      listen(eventName, (event) => {
        if (disposed) return;
        handler(event);
      })
        .then((unlisten) => {
          if (disposed) {
            unlisten();
            return;
          }
          activeUnlisteners.push(unlisten);
        })
        .catch(() => {});
    };

    registerTauriListener('clipboard-changed', () => {
      if (isAppLocked()) return;
      loadItems();
    });
    registerTauriListener('clipboard-chunk-progress', (event) => {
      if (isAppLocked()) return;
      const { index, total } = event.payload || {};
      showAppFeedback(i18n.t('item.chunkReceivedProgress', { index, total }), 'info', 1600);
    });
    registerTauriListener('clipboard-chunk-complete', (event) => {
      if (isAppLocked()) return;
      const { total, char_count } = event.payload || {};
      showAppFeedback(i18n.t('item.chunkReassembledSuccess', { total, chars: char_count }), 'success', 2800);
      loadItems();
    });
    registerTauriListener('clipboard-chunk-timeout', (event) => {
      if (isAppLocked()) return;
      const { received, total } = event.payload || {};
      showAppFeedback(i18n.t('item.chunkTimeoutWarning', { received, total }), 'error', 3600);
    });
    registerTauriListener(QUICK_NOTE_SAVED_EVENT, () => {
      if (isAppLocked()) return;
      loadItems();
    });
    registerTauriListener('open-settings', () => {
      if (isAppLocked()) return;
      const state = useAppStore.getState();
      if (state.isQuickInputOpen) {
        state.closeQuickInput?.();
      }
      setShowSettings(true);
    });
    registerTauriListener('app-locked', () => {
      lockAppState();
    });

    let lastWindowRefreshAt = 0;
    const refreshOnWindowActivate = () => {
      if (disposed || isAppLocked()) return;
      const now = Date.now();
      if (now - lastWindowRefreshAt < 1500) return;
      lastWindowRefreshAt = now;
      void syncItemsIfStale();
    };
    window.addEventListener('focus', refreshOnWindowActivate);

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        refreshOnWindowActivate();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const handleDevToolsShortcut = (event) => {
      if (!import.meta.env.DEV) return;
      if (
        event.key === 'F12'
        || ((event.ctrlKey || event.metaKey) && event.shiftKey && (event.key === 'I' || event.key === 'i'))
      ) {
        event.preventDefault();
        invoke('toggle_devtools').catch((err) => {
          console.warn('[DevTools] failed to toggle devtools:', err);
        });
      }
    };
    if (import.meta.env.DEV) {
      window.addEventListener('keydown', handleDevToolsShortcut);
    }

    let tourTimer = null;
    if (!safeGetStorageItem(TOUR_COMPLETED_STORAGE_KEY, null)) {
      tourTimer = setTimeout(() => {
        if (!disposed && !isAppLocked() && !hasActiveModalOverlay()) {
          startTour();
        }
      }, 1500);
    }

    return () => {
      disposed = true;
      if (idleHandle != null && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandle);
      }
      if (prewarmTimer != null) clearTimeout(prewarmTimer);
      if (tourTimer) clearTimeout(tourTimer);
      window.removeEventListener('focus', refreshOnWindowActivate);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('keydown', handleDevToolsShortcut);
      activeUnlisteners.forEach((unlisten) => {
        try {
          unlisten();
        } catch {
          // Ignore unlisten errors on teardown.
        }
      });
      activeUnlisteners.length = 0;
    };
  }, [i18n, loadConfigs, loadItems, lockAppState, setShowSettings, showAppFeedback, startTour, syncItemsIfStale]);

  // Auto-check for updates 3s after startup (silent, skipped while locked)
  useEffect(() => {
    const timer = setTimeout(() => {
      const state = useAppStore.getState();
      if (!state.lockStatusLoaded || (state.isLocked && state.hasPassword)) return;
      void checkForUpdate({ silent: true });
    }, 3000);
    return () => clearTimeout(timer);
  }, [checkForUpdate]);

  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    let raf1 = 0;
    let raf2 = 0;

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(async () => {
        const frontendReadyAt = performance.now();
        console.log(`[Startup:frontend] first_interactive at ${frontendReadyAt.toFixed(1)} ms`);

        try {
          const metrics = await invoke('get_startup_metrics');
          const frontendReadyUnixMs = Math.round(performance.timeOrigin + frontendReadyAt);
          const processToFrontendReadyMs =
            frontendReadyUnixMs - Number(metrics.processStartedAtUnixMs || 0);

          console.log('[Startup:e2e] backend_metrics', metrics);
          console.log(`[Startup:e2e] process_to_frontend_ready ${processToFrontendReadyMs} ms`);
        } catch (error) {
          console.warn('[Startup:e2e] failed to fetch backend metrics:', error);
        }
      });
    });

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);

  const showShortcutHelpRef = useRef(showShortcutHelp);
  useEffect(() => {
    showShortcutHelpRef.current = showShortcutHelp;
  }, [showShortcutHelp]);

  useEffect(() => {
    const handleGlobalAppHotkeys = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
      const state = useAppStore.getState();
      if (!state.lockStatusLoaded || (state.isLocked && state.hasPassword)) return;

      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key === ',') {
        if (hasActiveModalOverlay()) return;
        event.preventDefault();
        if (state.isQuickInputOpen) {
          state.closeQuickInput?.();
        }
        setShowSettings(true);
        return;
      }

      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (isEditableElement(event.target)) return;
      const isQuestionMark = event.key === '?' || (event.key === '/' && event.shiftKey);
      if (!isQuestionMark) return;
      const isCurrentlyOpen = Boolean(showShortcutHelpRef.current);
      if (!isCurrentlyOpen && hasActiveModalOverlay()) return;
      event.preventDefault();
      setShowShortcutHelp(!isCurrentlyOpen);
    };

    window.addEventListener('keydown', handleGlobalAppHotkeys);
    return () => window.removeEventListener('keydown', handleGlobalAppHotkeys);
  }, [setShowSettings, setShowShortcutHelp]);

  const prevOrderLockedRef = useRef(isOrderLocked);
  useEffect(() => {
    if (prevOrderLockedRef.current !== isOrderLocked) {
      prevOrderLockedRef.current = isOrderLocked;
      showAppFeedback(
        isOrderLocked
          ? t('history.orderLockedToast')
          : t('history.orderUnlockedToast'),
        'info',
        1400,
      );
    }
  }, [isOrderLocked, showAppFeedback, t]);
}
