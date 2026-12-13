import { useState, useEffect, useCallback } from 'react';
import { ACCENT_STORAGE_KEY } from '../constants/storageKeys';
import { safeGetStorageItem, safeSetStorageItem } from '../utils/safeStorage';

const ACCENT_PRESETS = ['blue', 'purple', 'pink', 'red', 'orange', 'yellow', 'green', 'graphite'];

const normalizeAccentColor = (value) => (
  typeof value === 'string' && ACCENT_PRESETS.includes(value) ? value : 'blue'
);

/**
 * Theme + accent color management hook
 * Supports light / dark / system modes and accent color presets
 */
export function useTheme(initialMode = 'system') {
  const [themeMode, setThemeMode] = useState(initialMode);

  const getEffectiveTheme = useCallback((mode) => {
    if (mode === 'system') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return mode;
  }, []);

  const applyTheme = useCallback((theme) => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark-mode');
    } else {
      document.documentElement.classList.remove('dark-mode');
    }
  }, []);

  useEffect(() => {
    applyTheme(getEffectiveTheme(themeMode));
  }, [themeMode, applyTheme, getEffectiveTheme]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
      if (themeMode === 'system') {
        applyTheme(mediaQuery.matches ? 'dark' : 'light');
      }
    };
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, [themeMode, applyTheme]);

  return { themeMode, setThemeMode };
}

export function getStoredAccentColor() {
  return normalizeAccentColor(safeGetStorageItem(ACCENT_STORAGE_KEY, 'blue'));
}

export function applyAccentColor(color) {
  const effectiveColor = normalizeAccentColor(color || getStoredAccentColor());
  if (typeof document !== 'undefined') {
    const el = document.documentElement;
    ACCENT_PRESETS.forEach((c) => el.classList.remove(`accent-${c}`));
    if (effectiveColor !== 'blue') {
      el.classList.add(`accent-${effectiveColor}`);
    }
  }
  safeSetStorageItem(ACCENT_STORAGE_KEY, effectiveColor);
}

// 模块加载时立即应用缓存的强调色，杜绝启动时闪烁默认蓝
if (typeof document !== 'undefined') {
  const cached = getStoredAccentColor();
  if (cached !== 'blue') {
    document.documentElement.classList.add(`accent-${cached}`);
  }
}
