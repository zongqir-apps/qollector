import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../store/useAppStore';
import { prewarmCodeLanguageDetection } from '../services/codeDetectionService';
import { QUICK_NOTE_SAVED_EVENT } from '../services/quickNoteService';
import { hasActiveModalOverlay, isEditableElement } from '../utils/domHelpers';
import { TOUR_COMPLETED_STORAGE_KEY } from '../constants/storageKeys';

export default function useAppRuntimeEvents({
  t,
  i18n,
  showAppFeedback,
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
    if (import.meta.env.DEV) {
      console.log('[Perf:App] Init useEffect START at', performance.now().toFixed(1), 'ms');
      console.log('[Perf:App] Calling loadConfigs() at', performance.now().toFixed(1), 'ms');
    }
    loadConfigs({ applyStartupView: true }).then((result) => {
      if (!result?.locked) {
        if (import.meta.env.DEV) {
          console.log('[Perf:App] Calling loadItems() at', performance.now().toFixed(1), 'ms');
        }
        loadItems();
      }
    });

    let prewarmTimer = null;
    let idleHandle = null;
    const warmup = () => {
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

    const unlistenClipboardPromise = listen('clipboard-changed', async () => {
      if (isAppLocked()) return;
      loadItems();
    });
    const unlistenChunkProgressPromise = listen('clipboard-chunk-progress', (event) => {
      if (isAppLocked()) return;
      const { index, total } = event.payload || {};
      showAppFeedback(i18n.t('item.chunkReceivedProgress', { index, total }), 'info', 1600);
    });
    const unlistenChunkCompletePromise = listen('clipboard-chunk-complete', (event) => {
      if (isAppLocked()) return;
      const { total, char_count } = event.payload || {};
      showAppFeedback(i18n.t('item.chunkReassembledSuccess', { total, chars: char_count }), 'success', 2800);
      loadItems();
    });
    const unlistenChunkTimeoutPromise = listen('clipboard-chunk-timeout', (event) => {
      if (isAppLocked()) return;
      const { received, total } = event.payload || {};
      showAppFeedback(i18n.t('item.chunkTimeoutWarning', { received, total }), 'error', 3600);
    });
    const unlistenQuickInputPromise = listen(QUICK_NOTE_SAVED_EVENT, () => {
      if (isAppLocked()) return;
      loadItems();
    });
    const unlistenOpenSettingsPromise = listen('open-settings', () => {
      if (isAppLocked()) return;
      setShowSettings(true);
    });
    const unlistenAppLockedPromise = listen('app-locked', () => {
      lockAppState();
    });

    let lastWindowRefreshAt = 0;
    const refreshOnWindowActivate = () => {
      if (isAppLocked()) return;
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
    if (!localStorage.getItem(TOUR_COMPLETED_STORAGE_KEY)) {
      tourTimer = setTimeout(() => {
        if (!isAppLocked()) {
          startTour();
        }
      }, 1500);
    }

    return () => {
      if (idleHandle != null && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandle);
      }
      if (prewarmTimer != null) clearTimeout(prewarmTimer);
      if (tourTimer) clearTimeout(tourTimer);
      window.removeEventListener('focus', refreshOnWindowActivate);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('keydown', handleDevToolsShortcut);
      unlistenClipboardPromise.then((unlisten) => unlisten()).catch(() => {});
      unlistenChunkProgressPromise.then((unlisten) => unlisten()).catch(() => {});
      unlistenChunkCompletePromise.then((unlisten) => unlisten()).catch(() => {});
      unlistenChunkTimeoutPromise.then((unlisten) => unlisten()).catch(() => {});
      unlistenQuickInputPromise.then((unlisten) => unlisten()).catch(() => {});
      unlistenOpenSettingsPromise.then((unlisten) => unlisten()).catch(() => {});
      unlistenAppLockedPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [i18n, loadConfigs, loadItems, lockAppState, setShowSettings, showAppFeedback, startTour, syncItemsIfStale]);

  // Auto-check for updates 3s after startup (silent)
  useEffect(() => {
    const timer = setTimeout(() => {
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

  useEffect(() => {
    const handleShortcutHelpHotkey = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
      const state = useAppStore.getState();
      if (!state.lockStatusLoaded || (state.isLocked && state.hasPassword)) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (isEditableElement(event.target)) return;
      const isQuestionMark = event.key === '?' || (event.key === '/' && event.shiftKey);
      if (!isQuestionMark) return;
      setShowShortcutHelp((current) => {
        if (!current && hasActiveModalOverlay()) {
          return current;
        }
        event.preventDefault();
        return !current;
      });
    };

    window.addEventListener('keydown', handleShortcutHelpHotkey);
    return () => window.removeEventListener('keydown', handleShortcutHelpHotkey);
  }, [setShowShortcutHelp]);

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
