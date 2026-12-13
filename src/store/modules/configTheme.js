export const createLoadConfigsAction = ({
  set,
  invoke,
  applyAccentColor,
  onLanguageSync,
  clearHistorySnapshot,
  supportsAutoPasteOnDoubleClick,
  supportsCopyOnSelect,
}) => async (options = {}) => {
  const applyStartupView = options?.applyStartupView === true;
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

    const hasPasswordResolved = hasLockRaw === null ? null : Boolean(hasLockRaw);
    if (hasPasswordResolved === true) {
      if (typeof clearHistorySnapshot === 'function') {
        clearHistorySnapshot();
      }
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.removeItem('qollect-quick-input-draft-v1');
        } catch {
          // Ignore storage failures.
        }
      }
    }

    let nextLocked = false;
    set((state) => {
      const effectiveHasPassword = hasPasswordResolved === null
        ? state.hasPassword
        : hasPasswordResolved;
      // Prefer authoritative backend lock state when available (prevents reload desync);
      // otherwise only auto-lock on initial startup hydration, and fail closed if lock check failed.
      const isInitialHydration = !state.lockStatusLoaded;
      const effectiveIsLocked = hasLockStatusObj
        ? Boolean(lockStatusRaw.is_locked)
        : hasPasswordResolved === null
          ? state.isLocked
          : effectiveHasPassword
            ? (isInitialHydration ? true : state.isLocked)
            : false;
      nextLocked = effectiveIsLocked;

      const effectiveEmailConfig = emailRelayConfig || state.emailRelayConfig || null;
      return {
        aiEnabled: aiConfig ? Boolean(aiConfig.enabled) : state.aiEnabled,
        ocrEnabled: ocrConfig ? ocrConfig.enabled !== false : state.ocrEnabled,
        emailRelayConfig: effectiveEmailConfig,
        emailRelayEnabled: Boolean(effectiveEmailConfig?.enabled),
        lockStatusLoaded: true,
        hasPassword: effectiveHasPassword,
        isLocked: effectiveIsLocked,
        ...(generalConfig ? {
          workbenchPanelEnabled: generalConfig.workbench_panel_enabled !== false,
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
          autoLayoutSwitchEnabled: true,
          textChunkSplitterEnabled: Boolean(generalConfig.text_chunk_splitter_enabled),
          showFavoritesOnly: (
            applyStartupView
            && !state.showFavoritesOnly
            && !state.activeFilterViewId
            && Boolean(generalConfig.startup_favorites_view_enabled)
          ) ? true : state.showFavoritesOnly,
        } : {}),
      };
    });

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
    set({ lockStatusLoaded: true });
    return { locked: false };
  }
};
