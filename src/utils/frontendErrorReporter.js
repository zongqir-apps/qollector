import { invoke } from '@tauri-apps/api/core';

export function normalizeFrontendError(errorLike, fallbackMessage = 'Unknown frontend error') {
  if (!errorLike) {
    return { message: fallbackMessage, stack: '' };
  }
  if (errorLike instanceof Error) {
    return {
      message: String(errorLike.message || errorLike.name || fallbackMessage),
      stack: String(errorLike.stack || ''),
    };
  }
  if (typeof errorLike === 'string') {
    return { message: errorLike || fallbackMessage, stack: '' };
  }
  if (typeof errorLike === 'object') {
    const msg = errorLike.message || errorLike.reason || errorLike.type;
    const stack = errorLike.stack || '';
    if (msg) {
      return { message: String(msg), stack: String(stack) };
    }
    try {
      return { message: JSON.stringify(errorLike).slice(0, 500), stack: '' };
    } catch {
      return { message: fallbackMessage, stack: '' };
    }
  }
  return { message: String(errorLike), stack: '' };
}

/**
 * @param {{
 *   reportFn?: (payload: { source: string, message: string, stack: string | null }) => any,
 *   dedupeWindowMs?: number,
 *   maxPerMinute?: number,
 *   nowFn?: () => number,
 * }} [options]
 */
export function createFrontendErrorReporter({
  reportFn,
  dedupeWindowMs = 5000,
  maxPerMinute = 12,
  nowFn = () => Date.now(),
} = {}) {
  const recentByKey = new Map();
  let windowTimestamps = [];

  return (source, errorLike, extraStack = '') => {
    const now = nowFn();
    const { message, stack } = normalizeFrontendError(errorLike);
    const combinedStack = [extraStack, stack].filter(Boolean).join('\n').trim();
    const key = `${source}::${message.slice(0, 160)}`;

    const lastSeen = recentByKey.get(key);
    if (lastSeen !== undefined && now - lastSeen < dedupeWindowMs) {
      return false;
    }

    windowTimestamps = windowTimestamps.filter((ts) => now - ts < 60_000);
    if (windowTimestamps.length >= maxPerMinute) {
      return false;
    }

    recentByKey.set(key, now);
    windowTimestamps.push(now);

    if (recentByKey.size > 64) {
      for (const [entryKey, ts] of recentByKey.entries()) {
        if (now - ts >= dedupeWindowMs) {
          recentByKey.delete(entryKey);
        }
      }
    }

    if (typeof reportFn === 'function') {
      try {
        const res = reportFn({ source, message, stack: combinedStack || null });
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // Never allow error telemetry itself to crash the app
      }
    }

    return true;
  };
}

const defaultReporter = createFrontendErrorReporter({
  reportFn: ({ source, message, stack }) =>
    invoke('report_frontend_error', { source, message, stack }),
});

export function reportFrontendError(source, errorLike, extraStack = '') {
  return defaultReporter(source, errorLike, extraStack);
}

let globalHandlersInstalled = false;

export function installGlobalFrontendErrorHandlers() {
  if (globalHandlersInstalled || typeof window === 'undefined') {
    return;
  }
  globalHandlersInstalled = true;

  window.addEventListener('error', (event) => {
    const err = event?.error || event?.message || 'Unhandled window error';
    const location = event?.filename
      ? `${event.filename}:${event.lineno || 0}:${event.colno || 0}`
      : '';
    reportFrontendError('window.error', err, location);
  });

  window.addEventListener('unhandledrejection', (event) => {
    reportFrontendError('window.unhandledrejection', event?.reason || 'Unhandled promise rejection');
  });
}
