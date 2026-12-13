import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import {
  installGlobalFrontendErrorHandlers,
  reportFrontendError,
} from './utils/frontendErrorReporter';
import './styles/index.css';
import { i18nReady } from './i18n';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import useAppStore from './store/useAppStore';

const hideSplashAndShowWindow = async (respectMinimizedFlag = true) => {
  const splash = document.getElementById('splash-screen');
  if (splash) {
    splash.classList.add('fade-out');
    setTimeout(() => splash.remove(), 300);
  }

  try {
    if (respectMinimizedFlag) {
      const startMinimized = await invoke('was_launched_minimized').catch(() => false);
      if (startMinimized) {
        return;
      }
    }
    const appWindow = getCurrentWindow();
    await appWindow.show();
    await appWindow.setFocus();
  } catch (error) {
    console.error('[Startup:frontend] failed to show window:', error);
  }
};

const renderBootstrapFallback = (error) => {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;
  const message = error instanceof Error ? error.message : String(error || 'Unknown startup error');
  ReactDOM.createRoot(rootEl).render(
    <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
      <h2 style={{ margin: '0 0 8px' }}>Qollect failed to start</h2>
      <p style={{ margin: '0 0 16px', opacity: 0.8 }}>{message}</p>
      <button type="button" onClick={() => window.location.reload()}>
        Reload
      </button>
    </div>,
  );
};

async function bootstrap() {
  installGlobalFrontendErrorHandlers();

  try {
    await i18nReady;
    if (import.meta.env.DEV) {
      await import('./mocks/browserTauriMock');
      if (typeof window !== 'undefined') {
        window.__QOLLECT_STORE__ = useAppStore;
      }
    }

    const app = (
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    );

    ReactDOM.createRoot(document.getElementById('root')).render(
      import.meta.env.DEV ? <React.StrictMode>{app}</React.StrictMode> : app,
    );

    // Remove splash screen and show window after React renders (unless launched with --minimized)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        void hideSplashAndShowWindow(true);
      });
    });
  } catch (error) {
    console.error('[Startup:frontend] fatal bootstrap error:', error);
    void reportFrontendError(error, 'bootstrap');
    renderBootstrapFallback(error);
    await hideSplashAndShowWindow(false);
  }
}

void bootstrap();
