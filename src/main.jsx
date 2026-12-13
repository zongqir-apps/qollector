import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { installGlobalFrontendErrorHandlers } from './utils/frontendErrorReporter';
import './styles/index.css';
import { i18nReady } from './i18n';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import useAppStore from './store/useAppStore';

async function bootstrap() {
  await i18nReady;
  if (import.meta.env.DEV) {
    await import('./mocks/browserTauriMock');
    if (typeof window !== 'undefined') {
      window.__QOLLECT_STORE__ = useAppStore;
    }
  }

  installGlobalFrontendErrorHandlers();

  const app = (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );

  ReactDOM.createRoot(document.getElementById('root')).render(
    import.meta.env.DEV ? <React.StrictMode>{app}</React.StrictMode> : app
  );

  // Remove splash screen and show window after React renders (unless launched with --minimized)
  requestAnimationFrame(() => {
    requestAnimationFrame(async () => {
      const splash = document.getElementById('splash-screen');
      if (splash) {
        splash.classList.add('fade-out');
        setTimeout(() => splash.remove(), 300);
      }

      try {
        const startMinimized = await invoke('was_launched_minimized').catch(() => false);
        if (startMinimized) {
          return;
        }
        const appWindow = getCurrentWindow();
        await appWindow.show();
        await appWindow.setFocus();
      } catch (error) {
        console.error('[Startup:frontend] failed to show window:', error);
      }
    });
  });
}

void bootstrap();
