export const mapGeneralConfigToStorePatch = (config) => {
  if (!config || typeof config !== 'object') return {};
  const patch = {};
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
  if ('copy_qollect_source_items' in config) {
    patch.copyQollectSourceItems = Boolean(config.copy_qollect_source_items);
  }
  if ('history_tag_shortcut_enabled' in config) {
    patch.historyTagShortcutEnabled = config.history_tag_shortcut_enabled !== false;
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
  invokeSave,
  syncToStore = /** @param {Record<string, any>} _patch */ (_patch) => {},
  isReady = () => true,
}) {
  /** @type {Promise<any>} */
  let queue = Promise.resolve();

  const patcher = (patchOrFn) => {
    const run = queue.catch(() => undefined).then(async () => {
      const current = getCurrentConfig();
      if (!isReady()) {
        return { ok: false, skipped: true, reason: 'not-loaded', config: current };
      }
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

  patcher.flush = () => queue.catch(() => undefined);
  return patcher;
}
