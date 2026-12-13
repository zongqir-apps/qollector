import {
  COLLECTION_RECENT_SEARCHES_STORAGE_KEY,
  HISTORY_RECENT_SEARCHES_STORAGE_KEY,
  QUICK_NOTE_DRAFT_STORAGE_KEY,
} from '../../constants/storageKeys.js';

export const createLoadConfigsAction = ({
  set,
  get = null,
  invoke,
  applyAccentColor,
  onLanguageSync,
  clearHistorySnapshot,
  supportsAutoPasteOnDoubleClick,
  supportsCopyOnSelect,
}) => {
  let loadConfigsSeq = 0;

  return async (options = {}) => {
    const requestSeq = ++loadConfigsSeq;
    const startLockEpoch = typeof get === 'function' ? get()?.lockEpoch : undefined;
    const applyStartupView = options?.applyStartupView === true;
    const isStaleRequest = () => (
      requestSeq !== loadConfigsSeq
      || (startLockEpoch !== undefined && typeof get === 'function' && get()?.lockEpoch !== startLockEpoch)
    );
    const safeInvoke = (cmd, fallback = null) => (
      Promise.resolve()
        .then(() => invoke(cmd))
        .catch((err) => {
          console.warn(`[Config] ${cmd} failed:`, err);
          return fallback;
        })
    );

    try {
      const [aiConfig, ocrConfig, generalConfig, lockStatusRaw, emailRelayConfig] = await Promise.all([
        safeInvoke('get_ai_config', null),
        safeInvoke('get_ocr_config', null),
        safeInvoke('get_general_config', null),
        safeInvoke('get_lock_status', null),
        safeInvoke('get_email_relay_config', null),
      ]);

      const hasLockStatusObj = lockStatusRaw && typeof lockStatusRaw === 'object'
        && typeof lockStatusRaw.has_password === 'boolean'
        && typeof lockStatusRaw.is_locked === 'boolean';
      const hasLockRaw = hasLockStatusObj
        ? lockStatusRaw.has_password
        : await safeInvoke('has_lock_password', null);

      // Drop stale responses so a slow startup hydration or pre-lock fetch cannot bypass LockScreen.
      if (isStaleRequest()) {
        return { locked: true, stale: true };
      }

      const hasPasswordResolved = hasLockRaw === null ? null : Boolean(hasLockRaw);
      if (hasPasswordResolved === true) {
        if (typeof clearHistorySnapshot === 'function') {
          clearHistorySnapshot();
        }
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.removeItem(QUICK_NOTE_DRAFT_STORAGE_KEY);
            localStorage.removeItem(HISTORY_RECENT_SEARCHES_STORAGE_KEY);
            localStorage.removeItem(COLLECTION_RECENT_SEARCHES_STORAGE_KEY);
          } catch {
            // Ignore storage failures.
          }
        }
      }

      let nextLocked = false;
      let droppedByLockEpoch = false;
      set((state) => {
        if (startLockEpoch !== undefined && state.lockEpoch !== startLockEpoch) {
          droppedByLockEpoch = true;
          nextLocked = true;
          return {};
        }
        const isInitialHydration = !state.lockStatusLoaded;
        // Fail closed if initial lock probe completely failed so a transient IPC error
        // cannot bypass LockScreen (`isLocked && hasPassword` must evaluate true).
        const effectiveHasPassword = hasPasswordResolved === null
          ? (isInitialHydration ? true : state.hasPassword)
          : hasPasswordResolved;
        let effectiveIsLocked = hasLockStatusObj
          ? Boolean(lockStatusRaw.is_locked)
          : hasPasswordResolved === null
            ? (isInitialHydration ? true : state.isLocked)
            : effectiveHasPassword
              ? (isInitialHydration ? true : state.isLocked)
              : false;
        // Never allow a background config refresh to silently unlock an already-locked session.
        if (!isInitialHydration && state.isLocked && state.hasPassword && !options?.allowUnlock) {
          effectiveIsLocked = true;
        }
        nextLocked = effectiveIsLocked;

        const effectiveEmailConfig = effectiveIsLocked
          ? null
          : (emailRelayConfig || state.emailRelayConfig || null);
        return {
          aiEnabled: aiConfig ? Boolean(aiConfig.enabled) : state.aiEnabled,
          ocrEnabled: ocrConfig ? ocrConfig.enabled !== false : state.ocrEnabled,
          emailRelayConfig: effectiveEmailConfig,
          emailRelayEnabled: Boolean(effectiveEmailConfig?.enabled),
          lockStatusLoaded: true,
          hasPassword: effectiveHasPassword,
          isLocked: effectiveIsLocked,
          ...(effectiveHasPassword ? {
            historyRecentSearches: [],
            collectionRecentSearches: [],
          } : {}),
          ...(generalConfig ? {
            // Legacy compatibility: Rust GeneralConfig stores right-panel state as `workbench_panel_enabled`.
            rightPanelEnabled: generalConfig.workbench_panel_enabled !== false,
            autoPasteOnDoubleClick: supportsAutoPasteOnDoubleClick
              && Boolean(generalConfig.auto_paste_on_double_click),
            copyOnSelectEnabled: supportsCopyOnSelect
              && Boolean(generalConfig.copy_on_select_enabled),
            copyOnSelectDoubleClickEnabled: generalConfig.copy_on_select_double_click_enabled !== false,
            copyOnSelectSmartReplaceEnabled: generalConfig.copy_on_select_smart_replace_enabled !== false,
            copyOnSelectKeyFallbackEnabled: Boolean(generalConfig.copy_on_select_key_fallback_enabled),
            copyQollectSourceItems: Boolean(generalConfig.copy_qollect_source_items),
            filterNoiseDigitsEnabled: generalConfig.filter_noise_digits_enabled !== false,
            ignoreSensitiveClipboardEnabled: generalConfig.ignore_sensitive_clipboard_enabled !== false,
            collapseDuplicateItemsEnabled: generalConfig.collapse_duplicate_items_enabled !== false,
            historyTagShortcutEnabled: generalConfig.history_tag_shortcut_enabled !== false,
            autoCleanupEnabled: generalConfig.auto_cleanup_enabled !== false,
            cleanupMaxItems: Math.max(100, Number(generalConfig.cleanup_max_items || 50000)),
            cleanupMaxAgeDays: Math.max(1, Number(generalConfig.cleanup_max_age_days || 90)),
            startupFavoritesViewEnabled: Boolean(generalConfig.startup_favorites_view_enabled),
            textChunkSplitterEnabled: Boolean(generalConfig.text_chunk_splitter_enabled),
            showFavoritesOnly: (
              applyStartupView
              && !state.showFavoritesOnly
              && Boolean(generalConfig.startup_favorites_view_enabled)
            ) ? true : state.showFavoritesOnly,
          } : {}),
        };
      });

      if (droppedByLockEpoch) {
        return { locked: true, stale: true };
      }

      if (generalConfig?.theme_mode) {
        set({ themeMode: generalConfig.theme_mode });
      }

      if (generalConfig && typeof applyAccentColor === 'function') {
        applyAccentColor(generalConfig.accent_color || 'blue');
      }

      if (
        generalConfig?.language
        && typeof onLanguageSync === 'function'
      ) {
        onLanguageSync(generalConfig.language);
      }

      return { locked: nextLocked };
    } catch (error) {
      console.error('加载配置失败:', error);
      if (isStaleRequest()) {
        return { locked: true, stale: true };
      }
      let nextLocked = true;
      set((state) => {
        const isInitialHydration = !state.lockStatusLoaded;
        const effectiveHasPassword = isInitialHydration ? true : state.hasPassword;
        const effectiveIsLocked = isInitialHydration ? true : state.isLocked;
        nextLocked = effectiveIsLocked;
        return {
          lockStatusLoaded: true,
          hasPassword: effectiveHasPassword,
          isLocked: effectiveIsLocked,
        };
      });
      return { locked: nextLocked };
    }
  };
};
