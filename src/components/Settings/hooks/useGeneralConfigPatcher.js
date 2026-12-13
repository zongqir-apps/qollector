import { useCallback, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../../../store/useAppStore';

export const mapGeneralConfigToStorePatch = (config) => {
  if (!config || typeof config !== 'object') return {};
  const patch = {};
  if ('startup_favorites_view_enabled' in config) {
    patch.startupFavoritesViewEnabled = Boolean(config.startup_favorites_view_enabled);
  }
  if ('auto_cleanup_enabled' in config) {
    patch.autoCleanupEnabled = config.auto_cleanup_enabled !== false;
  }
  if ('cleanup_max_age_days' in config) {
    patch.cleanupMaxAgeDays = Math.max(1, Number(config.cleanup_max_age_days || 90));
  }
  if ('cleanup_max_items' in config) {
    patch.cleanupMaxItems = Math.max(100, Number(config.cleanup_max_items || 50000));
  }
  if ('auto_paste_on_double_click' in config) {
    patch.autoPasteOnDoubleClick = Boolean(config.auto_paste_on_double_click);
  }
  if ('copy_on_select_enabled' in config) {
    patch.copyOnSelectEnabled = Boolean(config.copy_on_select_enabled);
  }
  if ('copy_on_select_double_click_enabled' in config) {
    patch.copyOnSelectDoubleClickEnabled = config.copy_on_select_double_click_enabled !== false;
  }
  if ('copy_on_select_smart_replace_enabled' in config) {
    patch.copyOnSelectSmartReplaceEnabled = config.copy_on_select_smart_replace_enabled !== false;
  }
  if ('copy_on_select_key_fallback_enabled' in config) {
    patch.copyOnSelectKeyFallbackEnabled = Boolean(config.copy_on_select_key_fallback_enabled);
  }
  if ('copy_qollect_source_items' in config) {
    patch.copyQollectSourceItems = Boolean(config.copy_qollect_source_items);
  }
  if ('filter_noise_digits_enabled' in config) {
    patch.filterNoiseDigitsEnabled = config.filter_noise_digits_enabled !== false;
  }
  if ('ignore_sensitive_clipboard_enabled' in config) {
    patch.ignoreSensitiveClipboardEnabled = config.ignore_sensitive_clipboard_enabled !== false;
  }
  if ('collapse_duplicate_items_enabled' in config) {
    patch.collapseDuplicateItemsEnabled = config.collapse_duplicate_items_enabled !== false;
  }
  if ('text_chunk_splitter_enabled' in config) {
    patch.textChunkSplitterEnabled = Boolean(config.text_chunk_splitter_enabled);
  }
  return patch;
};

/**
 * Serialized general_config persistence queue with optimistic UI update,
 * automatic Zustand store sync, and per-field rollback on IPC error so
 * rapid toggles across settings tabs can never overwrite each other with stale closures.
 */
export function createSerializedGeneralConfigPatcher({
  getCurrentConfig,
  setConfigState,
  invokeSave = (config) => invoke('update_general_config', { config }),
  syncToStore = (patch) => {
    const storePatch = mapGeneralConfigToStorePatch(patch);
    if (Object.keys(storePatch).length > 0) {
      useAppStore.getState().patchGeneralSettings(storePatch);
    }
  },
}) {
  let queue = Promise.resolve();

  return (patchOrFn) => {
    const run = queue.catch(() => undefined).then(async () => {
      const current = getCurrentConfig();
      const rawPatch = typeof patchOrFn === 'function' ? patchOrFn(current) : patchOrFn;
      if (!rawPatch || typeof rawPatch !== 'object' || Object.keys(rawPatch).length === 0) {
        return { ok: true, config: current };
      }

      const previousFieldValues = {};
      Object.keys(rawPatch).forEach((key) => {
        previousFieldValues[key] = current[key];
      });

      const optimisticNext = { ...current, ...rawPatch };
      setConfigState(optimisticNext);
      syncToStore(rawPatch);

      try {
        await invokeSave(optimisticNext);
        return { ok: true, config: optimisticNext };
      } catch (error) {
        const latest = getCurrentConfig();
        const rolledBack = { ...latest, ...previousFieldValues };
        setConfigState(rolledBack);
        syncToStore(previousFieldValues);
        return { ok: false, error, config: rolledBack };
      }
    });

    queue = run;
    return run;
  };
}

export default function useGeneralConfigPatcher(initialConfig) {
  const [generalConfig, setGeneralConfigState] = useState(initialConfig);
  const generalConfigRef = useRef(generalConfig);

  const setGeneralConfig = useCallback((nextOrUpdater) => {
    const next = typeof nextOrUpdater === 'function'
      ? nextOrUpdater(generalConfigRef.current)
      : nextOrUpdater;
    generalConfigRef.current = next;
    setGeneralConfigState(next);
  }, []);

  const patcherRef = useRef(null);
  const patchGeneralConfig = useCallback((patchOrFn) => {
    if (!patcherRef.current) {
      patcherRef.current = createSerializedGeneralConfigPatcher({
        getCurrentConfig: () => generalConfigRef.current,
        setConfigState: setGeneralConfig,
      });
    }
    return patcherRef.current(patchOrFn);
  }, [setGeneralConfig]);

  return {
    generalConfig,
    setGeneralConfig,
    patchGeneralConfig,
  };
}
