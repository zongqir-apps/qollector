import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { applyAccentColor } from '../../hooks/useTheme';
import useAppStore from '../../store/useAppStore';
import {
  SUPPORTS_AUTO_PASTE_ON_DOUBLE_CLICK,
  SUPPORTS_COPY_ON_SELECT,
} from '../../store/modules/platformSupport';
import useIsMounted from '../hooks/useIsMounted';
import SettingToggleRow from './primitives/SettingToggleRow';

const ACCENT_KEYS = ['blue', 'purple', 'pink', 'red', 'orange', 'yellow', 'green', 'graphite'];

const normalizeLanguageSelectValue = (lang) => (
  String(lang || '').toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN'
);

function GeneralSection({
  t,
  i18nLanguage,
  changeLanguage,
  generalConfig,
  generalConfigLoaded = true,
  patchGeneralConfig,
  onThemeModeChange,
  onSaveError,
  onCloseSettings,
}) {
  const [startupViewFeedback, setStartupViewFeedback] = useState(null);
  const [clearRecentDayPending, setClearRecentDayPending] = useState(false);
  const startupViewFeedbackTimerRef = useRef(null);
  const mountedRef = useIsMounted();
  const supportsAutoPasteOnDoubleClick = SUPPORTS_AUTO_PASTE_ON_DOUBLE_CLICK;
  const supportsCopyOnSelect = SUPPORTS_COPY_ON_SELECT;

  useEffect(() => () => {
    if (startupViewFeedbackTimerRef.current) {
      clearTimeout(startupViewFeedbackTimerRef.current);
    }
  }, []);

  const showStartupViewFeedback = (feedback, durationMs = 1800) => {
    if (!mountedRef.current) return;
    setStartupViewFeedback(feedback);
    if (startupViewFeedbackTimerRef.current) {
      clearTimeout(startupViewFeedbackTimerRef.current);
    }
    if (durationMs > 0) {
      startupViewFeedbackTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setStartupViewFeedback(null);
      }, durationMs);
    }
  };

  const persistToggle = async (patch) => {
    onSaveError?.(null);
    const result = await patchGeneralConfig(patch);
    if (!result.ok && !result.skipped) {
      console.error('Failed to save general toggle:', result.error);
      onSaveError?.(result.error);
    }
  };

  const isCalmPresetActive = generalConfig.startup_favorites_view_enabled
    && generalConfig.auto_cleanup_enabled
    && Number(generalConfig.cleanup_max_age_days) === 7
    && Number(generalConfig.cleanup_max_items) === 1000;

  return (
    <div className="settings-content">
      <div className="setting-group">
        <div className="sg-row">
          <span>{t('settings.general.language')}</span>
          <select
            value={normalizeLanguageSelectValue(i18nLanguage)}
            disabled={!generalConfigLoaded}
            onChange={(e) => {
              void changeLanguage(e.target.value);
            }}
            className="setting-select"
            aria-label={t('settings.general.language')}
          >
            <option value="zh-CN">{t('aiAssistant.language.zh-CN')}</option>
            <option value="en-US">{t('aiAssistant.language.en-US')}</option>
          </select>
        </div>
        <div className="sg-row">
          <span>{t('settings.general.theme')}</span>
          <select
            value={generalConfig.theme_mode || 'system'}
            disabled={!generalConfigLoaded}
            onChange={async (e) => {
              const newMode = e.target.value;
              const prevMode = generalConfig.theme_mode || 'system';
              onSaveError?.(null);
              if (onThemeModeChange) onThemeModeChange(newMode);
              const result = await patchGeneralConfig({ theme_mode: newMode });
              if (!result.ok) {
                console.error('Failed to save theme config:', result.error);
                if (onThemeModeChange) onThemeModeChange(prevMode);
                if (!result.skipped) onSaveError?.(result.error);
              }
            }}
            className="setting-select"
            aria-label={t('settings.general.theme')}
          >
            <option value="system">{t('settings.general.themeSystem')}</option>
            <option value="light">{t('settings.general.themeLight')}</option>
            <option value="dark">{t('settings.general.themeDark')}</option>
          </select>
        </div>
        <div className="sg-row sg-row-center">
          <span>{t('settings.general.accentColor')}</span>
          <div className="accent-swatch-list" role="group" aria-label={t('settings.general.accentColor')}>
            {ACCENT_KEYS.map((key) => {
              const isActive = (generalConfig.accent_color || 'blue') === key;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={!generalConfigLoaded}
                  title={t(`settings.general.accent.${key}`)}
                  aria-label={t(`settings.general.accent.${key}`)}
                  aria-pressed={isActive}
                  className={`accent-swatch-btn accent-swatch-${key}${isActive ? ' active' : ''}`}
                  onClick={async () => {
                    const prevAccent = generalConfig.accent_color || 'blue';
                    onSaveError?.(null);
                    applyAccentColor(key);
                    const result = await patchGeneralConfig({ accent_color: key });
                    if (!result.ok) {
                      console.error('Failed to save accent color:', result.error);
                      applyAccentColor(prevAccent);
                      if (!result.skipped) onSaveError?.(result.error);
                    }
                  }}
                >
                  {isActive && (
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                      <path
                        d="M2 5.5L4 7.5L8 3"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className="sg-row">
          <span>{t('settings.general.startupDefaultView')}</span>
          <select
            value={generalConfig.startup_favorites_view_enabled ? 'favorites' : 'all'}
            disabled={!generalConfigLoaded}
            onChange={async (e) => {
              const enableFavorites = e.target.value === 'favorites';
              const result = await patchGeneralConfig({ startup_favorites_view_enabled: enableFavorites });
              if (!result.ok) {
                console.error('Failed to save startup default view config:', result.error);
                showStartupViewFeedback({
                  type: 'error',
                  message: t('settings.general.startupDefaultViewSaveFailed'),
                }, 2600);
              }
            }}
            className="setting-select"
            aria-label={t('settings.general.startupDefaultView')}
          >
            <option value="all">{t('settings.general.startupDefaultViewAll')}</option>
            <option value="favorites">{t('settings.general.startupDefaultViewFavorites')}</option>
          </select>
        </div>
        <small className="setting-hint setting-hint-inline">
          {t('settings.general.startupDefaultViewHint')}
        </small>
        {generalConfig.startup_favorites_view_enabled && (
          <div className="sg-row sg-row-stack">
            <span>{t('settings.general.calmPresetTitle')}</span>
            <small className="setting-hint setting-hint-inline">
              {t('settings.general.calmPresetHint')}
            </small>
            <div className="setting-action-row">
              <button
                type="button"
                className="test-btn"
                disabled={!generalConfigLoaded}
                onClick={async () => {
                  const wasActive = isCalmPresetActive;
                  const result = await patchGeneralConfig((current) => (
                    wasActive
                      ? {
                        startup_favorites_view_enabled: false,
                        cleanup_max_age_days: Number(current.cleanup_max_age_days) === 7
                          ? 90
                          : current.cleanup_max_age_days,
                        cleanup_max_items: Number(current.cleanup_max_items) === 1000
                          ? 50000
                          : current.cleanup_max_items,
                      }
                      : {
                        startup_favorites_view_enabled: true,
                        auto_cleanup_enabled: true,
                        cleanup_max_age_days: 7,
                        cleanup_max_items: 1000,
                      }
                  ));
                  if (result.ok) {
                    showStartupViewFeedback({
                      type: 'success',
                      message: wasActive
                        ? t('settings.general.calmPresetDisabled')
                        : t('settings.general.calmPresetApplied'),
                    });
                  } else {
                    console.error('Failed to save calm preset config:', result.error);
                    showStartupViewFeedback({
                      type: 'error',
                      message: t('settings.general.calmPresetApplyFailed'),
                    }, 2600);
                  }
                }}
              >
                {isCalmPresetActive
                  ? t('settings.general.calmPresetDisableAction')
                  : t('settings.general.calmPresetAction')}
              </button>
              <button
                type="button"
                className="test-btn secondary"
                disabled={clearRecentDayPending}
                onClick={async () => {
                  setClearRecentDayPending(true);
                  try {
                    const deleted = await invoke('clear_recent_day_data');
                    await useAppStore.getState().loadItems();
                    // Clear ghost preview/compare/selection entries that may have just been deleted.
                    if (deleted > 0) {
                      const st = useAppStore.getState();
                      st.clearSelection?.();
                      if (st.previewItem?.id && !st.itemsById?.has(st.previewItem.id)) {
                        st.backFromPreview?.();
                      }
                      if (Array.isArray(st.compareItemIds) && st.compareItemIds.length > 0) {
                        const surviving = st.compareItemIds.filter((id) => st.itemsById?.has(id));
                        if (surviving.length < 2) {
                          st.closeRightPanel?.();
                        }
                      }
                    }
                    showStartupViewFeedback({
                      type: 'success',
                      message: t('settings.general.clearRecentDaySuccess', { count: deleted }),
                    });
                  } catch (error) {
                    console.error('Failed to clear recent day data:', error);
                    showStartupViewFeedback({
                      type: 'error',
                      message: t('settings.general.clearRecentDayFailed'),
                    }, 2600);
                  } finally {
                    if (mountedRef.current) {
                      setClearRecentDayPending(false);
                    }
                  }
                }}
              >
                {clearRecentDayPending
                  ? t('settings.general.clearRecentDayPending')
                  : t('settings.general.clearRecentDayAction')}
              </button>
            </div>
          </div>
        )}
      </div>
      {startupViewFeedback && (
        <small
          className={`setting-status setting-status-emphasis ${startupViewFeedback.type === 'error' ? 'error' : 'success'}`}
          role={startupViewFeedback.type === 'error' ? 'alert' : 'status'}
        >
          {startupViewFeedback.message}
        </small>
      )}

      <div className="setting-group setting-group-spaced">
        <div className="sg-row">
          <span>{t('settings.general.startTour')}</span>
          <button
            type="button"
            className="save-btn"
            onClick={() => {
              if (onCloseSettings) {
                onCloseSettings();
              } else {
                useAppStore.getState().setShowSettings(false);
              }
              setTimeout(() => {
                const state = useAppStore.getState();
                if (!state.lockStatusLoaded || (state.isLocked && state.hasPassword)) return;
                state.startTour();
              }, 300);
            }}
          >
            {t('settings.general.startTour')}
          </button>
        </div>
        <small className="setting-hint">{t('settings.general.startTourHint')}</small>
      </div>

      <div className="setting-group-title section-title">{t('settings.general.featureModules')}</div>
      <div className="feature-toggles">
        <SettingToggleRow
          className="setting-toggle-row"
          label={t('settings.general.autoPaste')}
          description={t('settings.general.autoPasteHint')}
          checked={supportsAutoPasteOnDoubleClick && (generalConfig.auto_paste_on_double_click || false)}
          disabled={!generalConfigLoaded || !supportsAutoPasteOnDoubleClick}
          onChange={(checked) => {
            if (!supportsAutoPasteOnDoubleClick) return;
            void persistToggle({ auto_paste_on_double_click: checked });
          }}
        />
        <SettingToggleRow
          className="setting-toggle-row"
          label={t('settings.general.copyOnSelect')}
          description={t('settings.general.copyOnSelectHint')}
          checked={supportsCopyOnSelect && (generalConfig.copy_on_select_enabled || false)}
          disabled={!generalConfigLoaded || !supportsCopyOnSelect}
          onChange={(checked) => {
            if (!supportsCopyOnSelect) return;
            void persistToggle({ copy_on_select_enabled: checked });
          }}
        />
        {supportsCopyOnSelect && generalConfig.copy_on_select_enabled && (
          <>
            <SettingToggleRow
              className="setting-toggle-row"
              indented
              label={t('settings.general.copyOnSelectDoubleClick')}
              description={t('settings.general.copyOnSelectDoubleClickHint')}
              checked={generalConfig.copy_on_select_double_click_enabled !== false}
              disabled={!generalConfigLoaded}
              onChange={(checked) => {
                void persistToggle({ copy_on_select_double_click_enabled: checked });
              }}
            />
            <SettingToggleRow
              className="setting-toggle-row"
              indented
              label={t('settings.general.copyOnSelectSmartReplace')}
              description={t('settings.general.copyOnSelectSmartReplaceHint')}
              checked={generalConfig.copy_on_select_smart_replace_enabled !== false}
              disabled={!generalConfigLoaded}
              onChange={(checked) => {
                void persistToggle({ copy_on_select_smart_replace_enabled: checked });
              }}
            />
            <SettingToggleRow
              className="setting-toggle-row"
              indented
              label={t('settings.general.copyOnSelectKeyFallback')}
              description={t('settings.general.copyOnSelectKeyFallbackHint')}
              checked={Boolean(generalConfig.copy_on_select_key_fallback_enabled)}
              disabled={!generalConfigLoaded}
              onChange={(checked) => {
                void persistToggle({ copy_on_select_key_fallback_enabled: checked });
              }}
            />
          </>
        )}
        <SettingToggleRow
          className="setting-toggle-row"
          label={t('settings.general.copyQollectSourceItems')}
          description={t('settings.general.copyQollectSourceItemsHint')}
          checked={generalConfig.copy_qollect_source_items || false}
          disabled={!generalConfigLoaded}
          onChange={(checked) => {
            void persistToggle({ copy_qollect_source_items: checked });
          }}
        />
        <SettingToggleRow
          className="setting-toggle-row"
          label={t('settings.general.filterNoiseDigits')}
          description={t('settings.general.filterNoiseDigitsHint')}
          checked={generalConfig.filter_noise_digits_enabled !== false}
          disabled={!generalConfigLoaded}
          onChange={(checked) => {
            void persistToggle({ filter_noise_digits_enabled: checked });
          }}
        />
        <SettingToggleRow
          className="setting-toggle-row"
          label={t('settings.general.ignoreSensitiveClipboard')}
          description={t('settings.general.ignoreSensitiveClipboardHint')}
          checked={generalConfig.ignore_sensitive_clipboard_enabled !== false}
          disabled={!generalConfigLoaded}
          onChange={(checked) => {
            void persistToggle({ ignore_sensitive_clipboard_enabled: checked });
          }}
        />
        <SettingToggleRow
          className="setting-toggle-row"
          label={t('settings.general.collapseDuplicateItems')}
          description={t('settings.general.collapseDuplicateItemsHint')}
          checked={generalConfig.collapse_duplicate_items_enabled !== false}
          disabled={!generalConfigLoaded}
          onChange={(checked) => {
            void persistToggle({ collapse_duplicate_items_enabled: checked });
          }}
        />
        <SettingToggleRow
          className="setting-toggle-row"
          label={t('settings.general.autostart')}
          description={t('settings.general.autostartHint')}
          checked={generalConfig.autostart_enabled || false}
          disabled={!generalConfigLoaded}
          onChange={(checked) => {
            void persistToggle({ autostart_enabled: checked });
          }}
        />
      </div>
    </div>
  );
}

export default GeneralSection;
