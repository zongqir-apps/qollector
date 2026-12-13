import {
  LAYOUT_LAST_ALL_SPLIT_WIDTH_STORAGE_KEY,
  LAYOUT_PRESET_STORAGE_KEY,
  LAYOUT_PRESET_WIDTHS_STORAGE_KEY,
  WINDOW_MODE_STORAGE_KEY,
  WINDOW_NORMAL_SIZE_STORAGE_KEY,
} from '../constants/storageKeys';
import {
  safeGetStorageItem,
  safeReadStorageJson,
  safeSetStorageItem,
  safeWriteStorageJson,
} from '../utils/safeStorage';

export const NORMAL_SIZE = { width: 800, height: 600 };
export const MINI_SIZE = { width: 320, height: 450 };
export const MINI_THRESHOLD = 450;
export const PANEL_CLOSE_THRESHOLD = 350;
export const WINDOW_MODE_MINI = 'mini';
export const WINDOW_MODE_NORMAL = 'normal';
export const LAYOUT_PRESET_FLOW = 'focus';
export const LAYOUT_PRESET_DETAIL = 'review';
export const LAYOUT_PRESET_DEFAULT = LAYOUT_PRESET_FLOW;
export const VIEW_MODE_MINI = 'mini';
export const VIEW_MODE_LEFT = 'left';
export const VIEW_MODE_RIGHT = 'right';
export const VIEW_MODE_ALL = 'all';

export const LAYOUT_PRESET_DEFAULT_WIDTHS = {
  [LAYOUT_PRESET_FLOW]: 300,
  [LAYOUT_PRESET_DETAIL]: 280,
};

const LAYOUT_PRESET_LEGACY_DEFAULT_WIDTHS = {
  [LAYOUT_PRESET_FLOW]: 360,
  [LAYOUT_PRESET_DETAIL]: 340,
};

export const isValidLayoutPreset = (preset) => (
  preset === LAYOUT_PRESET_FLOW || preset === LAYOUT_PRESET_DETAIL
);

export const clampHistoryWidth = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return LAYOUT_PRESET_DEFAULT_WIDTHS[LAYOUT_PRESET_DEFAULT];
  return Math.min(Math.max(Math.round(parsed), 220), 600);
};

export const normalizeLayoutPresetWidth = (preset, value) => {
  const width = clampHistoryWidth(value);
  const legacyDefault = LAYOUT_PRESET_LEGACY_DEFAULT_WIDTHS[preset];
  if (legacyDefault != null && width === legacyDefault) {
    return LAYOUT_PRESET_DEFAULT_WIDTHS[preset] ?? width;
  }
  return width;
};

export const readLayoutPreset = () => {
  const raw = safeGetStorageItem(LAYOUT_PRESET_STORAGE_KEY, null);
  return isValidLayoutPreset(raw) ? raw : LAYOUT_PRESET_DEFAULT;
};

export const readLayoutPresetWidths = () => {
  const defaults = { ...LAYOUT_PRESET_DEFAULT_WIDTHS };
  const parsed = safeReadStorageJson(LAYOUT_PRESET_WIDTHS_STORAGE_KEY, null);
  if (!parsed || typeof parsed !== 'object') return defaults;
  const next = { ...defaults };
  if (parsed[LAYOUT_PRESET_FLOW] != null) {
    next[LAYOUT_PRESET_FLOW] = normalizeLayoutPresetWidth(LAYOUT_PRESET_FLOW, parsed[LAYOUT_PRESET_FLOW]);
  }
  if (parsed[LAYOUT_PRESET_DETAIL] != null) {
    next[LAYOUT_PRESET_DETAIL] = normalizeLayoutPresetWidth(LAYOUT_PRESET_DETAIL, parsed[LAYOUT_PRESET_DETAIL]);
  }
  return next;
};

export const persistLayoutPreset = (preset) => {
  if (!isValidLayoutPreset(preset)) return;
  safeSetStorageItem(LAYOUT_PRESET_STORAGE_KEY, preset);
};

export const persistLayoutPresetWidths = (widths) => {
  if (!widths) return;
  safeWriteStorageJson(LAYOUT_PRESET_WIDTHS_STORAGE_KEY, widths);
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

export const normalizeNormalWindowSize = (size) => ({
  width: clampNormalWindowWidth(size?.width),
  height: clampNormalWindowHeight(size?.height),
});

export const readNormalWindowSize = () => {
  const parsed = safeReadStorageJson(WINDOW_NORMAL_SIZE_STORAGE_KEY, null);
  if (!parsed || typeof parsed !== 'object') return { ...NORMAL_SIZE };
  return normalizeNormalWindowSize(parsed);
};

export const persistNormalWindowSize = (size) => {
  if (!size) return;
  safeWriteStorageJson(WINDOW_NORMAL_SIZE_STORAGE_KEY, normalizeNormalWindowSize(size));
};

export const readStoredWindowMode = () => {
  const raw = safeGetStorageItem(WINDOW_MODE_STORAGE_KEY, null);
  return raw === WINDOW_MODE_NORMAL ? WINDOW_MODE_NORMAL : WINDOW_MODE_MINI;
};

export const persistWindowMode = (enterMini) => {
  safeSetStorageItem(WINDOW_MODE_STORAGE_KEY, enterMini ? WINDOW_MODE_MINI : WINDOW_MODE_NORMAL);
};

export const readLastAllSplitWidth = () => {
  const raw = safeGetStorageItem(LAYOUT_LAST_ALL_SPLIT_WIDTH_STORAGE_KEY, null);
  if (raw == null) return null;
  return normalizeLayoutPresetWidth(LAYOUT_PRESET_DETAIL, raw);
};

export const persistLastAllSplitWidth = (width) => {
  safeSetStorageItem(LAYOUT_LAST_ALL_SPLIT_WIDTH_STORAGE_KEY, String(clampHistoryWidth(width)));
};

export const computeInitialLeftWidth = () => {
  const preset = readLayoutPreset();
  const widths = readLayoutPresetWidths();
  const fallback = LAYOUT_PRESET_DEFAULT_WIDTHS[preset] || LAYOUT_PRESET_DEFAULT_WIDTHS[LAYOUT_PRESET_DEFAULT];
  const preferredAllWidth = preset === LAYOUT_PRESET_DETAIL ? readLastAllSplitWidth() : null;
  return clampHistoryWidth(widths[preset] ?? preferredAllWidth ?? fallback);
};
