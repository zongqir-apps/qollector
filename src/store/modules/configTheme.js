import { scrubSensitiveLocalStorage } from './runtimeActions.js';

export const createLoadConfigsAction = ({
  set,
  get = null,
  invoke,
  applyAccentColor,
  onLanguageSync,
  clearHistorySnapshot,
  supportsAutoPasteOnDoubleClick,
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
      // Phase 1: probe authoritative lock status + general config first so locked sessions
      // do not spam unlocked-only IPC endpoints (AI/OCR/Email) on boot.
      const [generalConfig, lockStatusRaw] = await Promise.all([
        safeInvoke('get_general_config', null),
        safeInvoke('get_lock_status', null),
      ]);

      const hasLockStatusObj = lockStatusRaw && typeof lockStatusRaw === 'object'
        && typeof lockStatusRaw.has_password === 'boolean'
        && typeof lockStatusRaw.is_locked === 'boolean';
      const hasLockRaw = hasLockStatusObj
        ? lockStatusRaw.has_password
        : await safeInvoke('has_lock_password', null);

      if (isStaleRequest()) {
        return { locked: true, stale: true };
      }

      const hasPasswordResolved = hasLockRaw === null ? null : Boolean(hasLockRaw);
      const currentStateBeforeIntegrations = typeof get === 'function' ? get() : null;
      const isInitialBeforeIntegrations = !currentStateBeforeIntegrations?.lockStatusLoaded;
      const predictedLocked = hasLockStatusObj
        ? Boolean(lockStatusRaw.is_locked)
        : hasPasswordResolved === null
          ? (isInitialBeforeIntegrations ? true : Boolean(currentStateBeforeIntegrations?.isLocked))
          : hasPasswordResolved
            ? (isInitialBeforeIntegrations ? true : Boolean(currentStateBeforeIntegrations?.isLocked))
            : false;

      // Phase 2: fetch integration configs only when unlocked.
      const [aiConfig, ocrConfig, emailRelayConfig] = predictedLocked
        ? [null, null, null]
        : await Promise.all([
          safeInvoke('get_ai_config', null),
          safeInvoke('get_ocr_config', null),
          safeInvoke('get_email_relay_config', null),
        ]);

      // Drop stale responses so a slow startup hydration or pre-lock fetch cannot bypass LockScreen.
      if (isStaleRequest()) {
        return { locked: true, stale: true };
      }

      if (hasPasswordResolved === true) {
        if (typeof clearHistorySnapshot === 'function') {
          clearHistorySnapshot();
        }
        scrubSensitiveLocalStorage({ includeLayoutPrefs: false, includeUserPrefs: false });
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

        // Strip SMTP password from global Zustand store (keep only UI-facing fields).
        const rawEmailConfig = effectiveIsLocked ? null : (emailRelayConfig || null);
        const sanitizedEmailConfig = rawEmailConfig
          ? {
            enabled: Boolean(rawEmailConfig.enabled),
            from_address: rawEmailConfig.from_address || '',
            smtp_host: rawEmailConfig.smtp_host || '',
            smtp_port: rawEmailConfig.smtp_port,
          }
          : (effectiveIsLocked ? null : state.emailRelayConfig || null);

        return {
          aiEnabled: aiConfig ? Boolean(aiConfig.enabled) : state.aiEnabled,
          ocrEnabled: ocrConfig ? ocrConfig.enabled !== false : state.ocrEnabled,
          emailRelayConfig: sanitizedEmailConfig,
          emailRelayEnabled: Boolean(sanitizedEmailConfig?.enabled),
          lockStatusLoaded: true,
          hasPassword: effectiveHasPassword,
          isLocked: effectiveIsLocked,
          ...(effectiveHasPassword && (effectiveIsLocked || isInitialHydration) ? {
            historyRecentSearches: [],
            collectionRecentSearches: [],
          } : {}),
          ...(generalConfig ? {
            // Hydrate rightPanelEnabled ONLY on initial boot so closing Settings never clobbers
            // the user's current single-column or narrow-window layout state.
            ...(isInitialHydration ? {
              // Legacy compatibility: Rust GeneralConfig stores right-panel state as `workbench_panel_enabled`.
              rightPanelEnabled: generalConfig.workbench_panel_enabled !== false,
            } : {}),
            ...(generalConfig.theme_mode ? { themeMode: generalConfig.theme_mode } : {}),
            autoPasteOnDoubleClick: Boolean(supportsAutoPasteOnDoubleClick)
              && Boolean(generalConfig.auto_paste_on_double_click),
            copyQollectSourceItems: Boolean(generalConfig.copy_qollect_source_items),
            historyTagShortcutEnabled: generalConfig.history_tag_shortcut_enabled !== false,
            autoCleanupEnabled: generalConfig.auto_cleanup_enabled !== false,
            cleanupMaxItems: Math.max(100, Number(generalConfig.cleanup_max_items || 50000)),
            cleanupMaxAgeDays: Math.max(1, Number(generalConfig.cleanup_max_age_days || 90)),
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
