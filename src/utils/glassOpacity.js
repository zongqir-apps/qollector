import { GLASS_STORAGE_KEY } from '../constants/storageKeys.js';
import { safeGetStorageItem, safeSetStorageItem } from './safeStorage.js';

export { GLASS_STORAGE_KEY };
export const GLASS_OPACITY_EVENT = 'qollect:glass-opacity-changed';
export const GLASS_DEFAULT = 1.0;
export const GLASS_MIN = 0.05;
export const GLASS_MAX = 1.0;
export const GLASS_STEP = 0.03;

export function clampGlassOpacity(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return GLASS_DEFAULT;
  return Math.round(Math.min(Math.max(numeric, GLASS_MIN), GLASS_MAX) * 100) / 100;
}

export function applyGlassOpacity(value) {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--glass-opacity', String(clampGlassOpacity(value)));
}

export function readStoredGlassOpacity() {
  const raw = Number.parseFloat(safeGetStorageItem(GLASS_STORAGE_KEY, '') || '');
  return Number.isFinite(raw) ? clampGlassOpacity(raw) : GLASS_DEFAULT;
}

export function persistGlassOpacity(value) {
  safeSetStorageItem(GLASS_STORAGE_KEY, String(clampGlassOpacity(value)));
}

export function broadcastGlassOpacity(value) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(GLASS_OPACITY_EVENT, { detail: value }));
}
