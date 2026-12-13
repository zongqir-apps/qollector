export const GLASS_STORAGE_KEY = 'qollect-glass-opacity';
export const GLASS_OPACITY_EVENT = 'qollect:glass-opacity-changed';
export const GLASS_DEFAULT = 1.0;
export const GLASS_MIN = 0.05;
export const GLASS_MAX = 1.0;
export const GLASS_STEP = 0.03;

export function clampGlassOpacity(value) {
  return Math.round(Math.min(Math.max(value, GLASS_MIN), GLASS_MAX) * 100) / 100;
}

export function applyGlassOpacity(value) {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--glass-opacity', String(value));
}

export function readStoredGlassOpacity() {
  if (typeof localStorage === 'undefined') return GLASS_DEFAULT;
  try {
    const raw = Number.parseFloat(localStorage.getItem(GLASS_STORAGE_KEY) || '');
    return Number.isFinite(raw) ? clampGlassOpacity(raw) : GLASS_DEFAULT;
  } catch {
    return GLASS_DEFAULT;
  }
}

export function persistGlassOpacity(value) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(GLASS_STORAGE_KEY, String(value));
  } catch {
    // Ignore storage failures.
  }
}

export function broadcastGlassOpacity(value) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(GLASS_OPACITY_EVENT, { detail: value }));
}
