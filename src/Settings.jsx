import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { useTranslation } from 'react-i18next';
import useAppStore from './store/useAppStore';
import { safeSetStorageItem } from './utils/safeStorage';
import useIsMounted from './components/hooks/useIsMounted';
import useModalLayer from './components/hooks/useModalLayer';
import DataSecurityDataSection from './components/Settings/DataSecurityDataSection';
import DataSecuritySecuritySection from './components/Settings/DataSecuritySecuritySection';
import IntegrationsShareSection from './components/Settings/IntegrationsShareSection';
import IntegrationsCoreSection from './components/Settings/IntegrationsCoreSection';
import GeneralSection from './components/Settings/GeneralSection';
import ShortcutsSection from './components/Settings/ShortcutsSection';
import SettingsTabNav from './components/Settings/SettingsTabNav';
import SettingsSearchHeader from './components/Settings/SettingsSearchHeader';
import AboutSection from './components/Settings/AboutSection';
import useShortcutSettings from './components/Settings/hooks/useShortcutSettings';
import useIntegrationsSettings from './components/Settings/hooks/useIntegrationsSettings';
import useSettingsSearch, { SETTINGS_SEARCH_ANCHOR } from './components/Settings/hooks/useSettingsSearch';
import useDataSecurityActions from './components/Settings/hooks/useDataSecurityActions';
import useGeneralConfigPatcher from './components/Settings/hooks/useGeneralConfigPatcher';
import './Settings.css';

const VALID_SETTINGS_TABS = new Set(['general', 'shortcuts', 'integrations', 'dataSecurity', 'about']);

const normalizeSettingsTab = (tab) => {
  const raw = String(tab || '').trim();
  if (VALID_SETTINGS_TABS.has(raw)) return raw;
  const key = raw.toLowerCase();
  if (VALID_SETTINGS_TABS.has(key)) return key;
  if (['ai', 'ocr', 'mcp', 'share', 'collector', 'email'].includes(key)) return 'integrations';
  if (['data', 'datasecurity', 'security', 'lock', 'backup', 'export', 'import'].includes(key)) {
    return 'dataSecurity';
  }
  return 'general';
};

const clampNumber = (value, min, max) => Math.min(max, Math.max(min, value));

const parseInteger = (rawValue, fallback) => {
  const parsed = parseInt(rawValue, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const getWheelNextNumber = ({
  rawValue,
  fallback,
  min,
  max,
  step = 1,
  deltaY,
}) => {
  const current = clampNumber(parseInteger(rawValue, fallback), min, max);
  if (deltaY === 0) return current;
  const direction = deltaY < 0 ? 1 : -1;
  return clampNumber(current + (direction * step), min, max);
};

function Settings({ onClose, themeMode, onThemeModeChange, onConfigChange }) {
  const { t, i18n } = useTranslation();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const mountedRef = useIsMounted();
  const dialogRef = useRef(null);
  const settingsInitialTab = useAppStore((s) => s.settingsInitialTab);
  const [prevInitialTab, setPrevInitialTab] = useState(settingsInitialTab);
  const [activeTab, setActiveTabState] = useState(() => normalizeSettingsTab(settingsInitialTab));
  const settingsPanelsRef = useRef(null);
  const [settingsSaveError, setSettingsSaveError] = useState('');
  const [generalConfigLoaded, setGeneralConfigLoaded] = useState(false);
  const [configsLoaded, setConfigsLoaded] = useState(false);
  const [isSavingIntegrations, setIsSavingIntegrations] = useState(false);

  if (settingsInitialTab !== prevInitialTab) {
    setPrevInitialTab(settingsInitialTab);
    if (settingsInitialTab) {
      setActiveTabState(normalizeSettingsTab(settingsInitialTab));
    }
  }

  const {
    generalConfig,
    setGeneralConfig,
    patchGeneralConfig,
    flushGeneralConfigWrites,
  } = useGeneralConfigPatcher(() => ({
    max_pinned_items: 10,
    language: 'zh-CN',
    theme_mode: themeMode || 'system',
    toggle_window_shortcut_enabled: true,
    toggle_window_shortcut: 'alt+x',
    history_tag_shortcut_enabled: true,
    auto_cleanup_enabled: true,
    cleanup_max_items: 50000,
    cleanup_max_age_days: 90,
    copy_qollect_source_items: false,
    copy_on_select_key_fallback_enabled: false,
    startup_favorites_view_enabled: false,
    autostart_enabled: true,
    auto_layout_switch_enabled: true,
  }), { isReady: generalConfigLoaded });

  const [appVersion, setAppVersion] = useState('');
  const updateInfo = useAppStore((s) => s.updateInfo);
  const aboutUpdateStatus = useAppStore((s) => s.updateStatus);
  const aboutDownloadPercent = useAppStore((s) => s.updateProgress);
  const aboutUpdateError = useAppStore((s) => s.updateError);
  const checkForUpdate = useAppStore((s) => s.checkForUpdate);
  const downloadAndInstallUpdate = useAppStore((s) => s.downloadAndInstallUpdate);
  const relaunchAfterUpdate = useAppStore((s) => s.relaunchAfterUpdate);
  const aboutUpdateVersion = updateInfo?.version || '';
  const aboutUpdateRef = updateInfo?.update || null;

  useEffect(() => {
    let active = true;
    getVersion()
      .then((v) => {
        if (active) setAppVersion(v);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleCheckUpdate = useCallback(async () => {
    await checkForUpdate({ silent: false });
  }, [checkForUpdate]);

  const handleDownloadAndRestart = useCallback(async () => {
    await downloadAndInstallUpdate({ autoRelaunch: true });
  }, [downloadAndInstallUpdate]);

  const handleRelaunchAfterUpdate = useCallback(async () => {
    await relaunchAfterUpdate();
  }, [relaunchAfterUpdate]);

  const dataSecurity = useDataSecurityActions({ t, onConfigChange });
  const { setLockHasPassword, setClearDataConfirm } = dataSecurity;

  const setActiveTab = useCallback((nextTab) => {
    setActiveTabState((prev) => {
      if (prev === 'dataSecurity' && nextTab !== 'dataSecurity') {
        setClearDataConfirm(false);
      }
      return nextTab;
    });
  }, [setClearDataConfirm]);

  const search = useSettingsSearch({
    t,
    activeTab,
    setActiveTab,
    settingsPanelsRef,
  });

  const integrations = useIntegrationsSettings({ t, onConfigChange, configsLoaded });
  const { loadIntegrationConfigs, saveIntegrations } = integrations;

  const loadIntegrationConfigsRef = useRef(loadIntegrationConfigs);
  useEffect(() => {
    loadIntegrationConfigsRef.current = loadIntegrationConfigs;
  }, [loadIntegrationConfigs]);

  const {
    normalizeShortcutText,
    shortcutError,
    recordingTarget,
    stopShortcutRecording,
    startShortcutRecording,
    getTagShortcutDisplay,
    restoreShortcutDefaults,
    saveShortcutConfig,
  } = useShortcutSettings({
    t,
    activeTab,
    generalConfig,
    patchGeneralConfig,
  });

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      invoke('get_general_config'),
      invoke('has_lock_password').catch(() => null),
    ])
      .then(async ([general, hasLock]) => {
        if (cancelled) return;
        setGeneralConfig(general);
        setGeneralConfigLoaded(true);
        if (typeof hasLock === 'boolean') {
          setLockHasPassword(hasLock);
        }
        await loadIntegrationConfigsRef.current?.();
        if (!cancelled) {
          setConfigsLoaded(true);
        }
      })
      .catch((error) => {
        console.error('Settings load failed:', error);
        if (!cancelled) {
          setSettingsSaveError(tRef.current('settings.loadFailed', { error: String(error) }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [setGeneralConfig, setLockHasPassword]);

  const isBusy = Boolean(
    isSavingIntegrations
    || dataSecurity.exporting
    || dataSecurity.importing
    || dataSecurity.clearing,
  );

  const reportGeneralSaveError = useCallback((error) => {
    if (!mountedRef.current) return;
    if (!error) {
      setSettingsSaveError('');
      return;
    }
    const message = typeof error === 'string' ? error : (error?.message || String(error));
    setSettingsSaveError(t('error.saveFailed', { error: message }));
  }, [mountedRef, t]);

  const changeLanguage = async (lng) => {
    if (!generalConfigLoaded) return;
    const prevLng = i18n.language;
    setSettingsSaveError('');
    await i18n.changeLanguage(lng);
    safeSetStorageItem('language', lng);
    const result = await patchGeneralConfig({ language: lng });
    if (!result.ok) {
      console.error('Settings language save failed:', result.error);
      await i18n.changeLanguage(prevLng);
      safeSetStorageItem('language', prevLng);
      reportGeneralSaveError(result.error);
    }
  };

  const handleClose = useCallback(() => {
    if (isBusy) return;
    setSettingsSaveError('');
    if (onConfigChange) {
      void flushGeneralConfigWrites().finally(() => {
        onConfigChange();
      });
    }
    onClose();
  }, [flushGeneralConfigWrites, isBusy, onClose, onConfigChange]);

  const { settingsSearchDropdownOpen, setSettingsSearchDropdownOpen } = search;

  useModalLayer({
    isOpen: true,
    containerRef: dialogRef,
    onDismiss: () => {
      if (recordingTarget) {
        stopShortcutRecording();
        return;
      }
      // If user is manually editing a shortcut text input, Escape cancels that input first instead of closing Settings.
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLInputElement && activeEl.classList.contains('shortcut-input')) {
        activeEl.blur();
        return;
      }
      if (settingsSearchDropdownOpen) {
        setSettingsSearchDropdownOpen(false);
        return;
      }
      handleClose();
    },
    canDismiss: () => Boolean(recordingTarget || settingsSearchDropdownOpen || !isBusy),
    autoFocus: true,
    priority: 10,
  });

  const handleIntegrationsSave = async () => {
    if (!configsLoaded || isSavingIntegrations) return;
    setIsSavingIntegrations(true);
    setSettingsSaveError('');
    try {
      const result = await saveIntegrations();
      if (!mountedRef.current) return;
      if (result.success) {
        setIsSavingIntegrations(false);
        setSettingsSaveError('');
        if (onConfigChange) {
          void flushGeneralConfigWrites().finally(() => {
            onConfigChange();
          });
        }
        onClose();
        return;
      }
      setSettingsSaveError(t('error.saveFailed', { error: String(result.error) }));
    } catch (error) {
      if (mountedRef.current) {
        setSettingsSaveError(t('error.saveFailed', { error: String(error) }));
      }
    } finally {
      if (mountedRef.current) {
        setIsSavingIntegrations(false);
      }
    }
  };

  return (
    <div
      className="settings-overlay"
      data-modal-overlay="true"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          handleClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.title')}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <SettingsSearchHeader
          t={t}
          onClose={handleClose}
          closeDisabled={isBusy}
          settingsSearchQuery={search.settingsSearchQuery}
          settingsSearchDropdownOpen={search.settingsSearchDropdownOpen}
          setSettingsSearchDropdownOpen={search.setSettingsSearchDropdownOpen}
          settingsSearchActiveIndex={search.settingsSearchActiveIndex}
          setSettingsSearchActiveIndex={search.setSettingsSearchActiveIndex}
          settingsSearchResults={search.settingsSearchResults}
          selectedSettingsSearchResult={search.selectedSettingsSearchResult}
          onSearchChange={search.handleSettingsSearchChange}
          onSearchFocus={search.handleSettingsSearchFocus}
          onSearchKeyDown={search.handleSettingsSearchKeyDown}
          onSearchSubmit={search.handleSettingsSearchSubmit}
          onNavigateResult={search.navigateToSettingsSearchResult}
        />

        <div className="settings-main">
          <SettingsTabNav
            t={t}
            activeTab={activeTab}
            onOpenGeneral={() => setActiveTab('general')}
            onOpenShortcuts={() => setActiveTab('shortcuts')}
            onOpenIntegrations={() => activeTab !== 'integrations' && setActiveTab('integrations')}
            onOpenDataSecurity={() => activeTab !== 'dataSecurity' && setActiveTab('dataSecurity')}
            onOpenAbout={() => setActiveTab('about')}
          />

          <div className="settings-panels" ref={settingsPanelsRef}>
            {activeTab === 'general' && (
              <div className="settings-anchor-target" data-settings-anchor={SETTINGS_SEARCH_ANCHOR.general}>
                <GeneralSection
                  t={t}
                  i18nLanguage={i18n.language}
                  changeLanguage={changeLanguage}
                  generalConfig={generalConfig}
                  generalConfigLoaded={generalConfigLoaded}
                  patchGeneralConfig={patchGeneralConfig}
                  onThemeModeChange={onThemeModeChange}
                  onSaveError={reportGeneralSaveError}
                  onCloseSettings={handleClose}
                />
              </div>
            )}

            {activeTab === 'shortcuts' && (
              <div className="settings-anchor-target" data-settings-anchor={SETTINGS_SEARCH_ANCHOR.shortcuts}>
                <ShortcutsSection
                  t={t}
                  generalConfig={generalConfig}
                  generalConfigLoaded={generalConfigLoaded}
                  saveShortcutConfig={saveShortcutConfig}
                  normalizeShortcutText={normalizeShortcutText}
                  recordingTarget={recordingTarget}
                  stopShortcutRecording={stopShortcutRecording}
                  startShortcutRecording={startShortcutRecording}
                  onConfigChange={onConfigChange}
                  getTagShortcutDisplay={getTagShortcutDisplay}
                  shortcutError={shortcutError}
                  restoreShortcutDefaults={restoreShortcutDefaults}
                />
              </div>
            )}

            {activeTab === 'integrations' && (
              <div className="settings-anchor-target" data-settings-anchor={SETTINGS_SEARCH_ANCHOR.integrationsCore}>
                <IntegrationsCoreSection
                  t={t}
                  generalConfig={generalConfig}
                  generalConfigLoaded={generalConfigLoaded}
                  patchGeneralConfig={patchGeneralConfig}
                  aiConfig={integrations.aiConfig}
                  ocrConfig={integrations.ocrConfig}
                  mcpConfig={integrations.mcpConfig}
                  mcpError={integrations.mcpError}
                  collectorConfig={integrations.collectorConfig}
                  setCollectorConfig={integrations.setCollectorConfig}
                  collectorTesting={integrations.collectorTesting}
                  collectorTestResult={integrations.collectorTestResult}
                  collectorStatus={integrations.collectorStatus}
                  collectorSyncing={integrations.collectorSyncing}
                  collectorSyncResult={integrations.collectorSyncResult}
                  showCollectorToken={integrations.showCollectorToken}
                  setShowCollectorToken={integrations.setShowCollectorToken}
                  actualMcpPort={integrations.actualMcpPort}
                  collapsedSections={integrations.collapsedSections}
                  toggleSection={integrations.toggleSection}
                  onToggleAiEnabled={integrations.handleAiEnabledChange}
                  onToggleAutoTranslateEnabled={integrations.handleAutoTranslateEnabledChange}
                  onChangeAutoTranslateSourceLang={integrations.handleAutoTranslateSourceLangChange}
                  onChangeAutoTranslateTargetLang={integrations.handleAutoTranslateTargetLangChange}
                  onToggleMcpEnabled={integrations.handleMcpEnabledChange}
                  onToggleCollectorEnabled={integrations.handleCollectorEnabledChange}
                  handleCollectorTest={integrations.handleCollectorTest}
                  handleCollectorSync={integrations.handleCollectorSync}
                  emailRelayConfig={integrations.emailRelayConfig}
                  setEmailRelayConfig={integrations.setEmailRelayConfig}
                  emailRelayTesting={integrations.emailRelayTesting}
                  emailRelayTestResult={integrations.emailRelayTestResult}
                  showEmailPassword={integrations.showEmailPassword}
                  setShowEmailPassword={integrations.setShowEmailPassword}
                  onToggleEmailRelayEnabled={integrations.handleEmailRelayEnabledChange}
                  handleEmailRelayTest={integrations.handleEmailRelayTest}
                  getAiProviderValue={integrations.getAiProviderValue}
                  handleAiProviderChange={integrations.handleAiProviderChange}
                  customName={integrations.customName}
                  setCustomName={integrations.setCustomName}
                  customUrl={integrations.customUrl}
                  setCustomUrl={integrations.setCustomUrl}
                  currentAiApiKey={integrations.currentAiApiKey}
                  setCurrentAiApiKey={integrations.setCurrentAiApiKey}
                  currentAiModel={integrations.currentAiModel}
                  setCurrentAiModel={integrations.setCurrentAiModel}
                  showAiApiKey={integrations.showAiApiKey}
                  setShowAiApiKey={integrations.setShowAiApiKey}
                  availableModels={integrations.availableModels}
                  modelInputMode={integrations.modelInputMode}
                  setModelInputMode={integrations.setModelInputMode}
                  handleRefreshModels={integrations.handleRefreshModels}
                  refreshingModels={integrations.refreshingModels}
                  refreshModelsResult={integrations.refreshModelsResult}
                  handleAiTest={integrations.handleAiTest}
                  aiTesting={integrations.aiTesting}
                  aiTestResult={integrations.aiTestResult}
                  currentOcrApiKey={integrations.currentOcrApiKey}
                  setCurrentOcrApiKey={integrations.setCurrentOcrApiKey}
                  currentOcrModel={integrations.currentOcrModel}
                  setCurrentOcrModel={integrations.setCurrentOcrModel}
                  showOcrApiKey={integrations.showOcrApiKey}
                  setShowOcrApiKey={integrations.setShowOcrApiKey}
                  setOcrConfig={integrations.setOcrConfig}
                  handleOcrTest={integrations.handleOcrTest}
                  ocrTesting={integrations.ocrTesting}
                  ocrTestResult={integrations.ocrTestResult}
                  setMcpConfig={integrations.setMcpConfig}
                  getWheelNextNumber={getWheelNextNumber}
                  copySuccess={integrations.copySuccess}
                  setCopySuccess={integrations.setCopySuccess}
                />
              </div>
            )}

            {activeTab === 'dataSecurity' && (
              <div className="settings-anchor-target" data-settings-anchor={SETTINGS_SEARCH_ANCHOR.data}>
                <DataSecurityDataSection
                  t={t}
                  generalConfig={generalConfig}
                  generalConfigLoaded={generalConfigLoaded}
                  patchGeneralConfig={patchGeneralConfig}
                  getWheelNextNumber={getWheelNextNumber}
                  exportIncludeImages={dataSecurity.exportIncludeImages}
                  setExportIncludeImages={dataSecurity.setExportIncludeImages}
                  exportEncrypt={dataSecurity.exportEncrypt}
                  setExportEncrypt={dataSecurity.setExportEncrypt}
                  exportPassword={dataSecurity.exportPassword}
                  setExportPassword={dataSecurity.setExportPassword}
                  exportConfirmPassword={dataSecurity.exportConfirmPassword}
                  setExportConfirmPassword={dataSecurity.setExportConfirmPassword}
                  exporting={dataSecurity.exporting}
                  importing={dataSecurity.importing}
                  handleExport={dataSecurity.handleExport}
                  setImportNeedPassword={dataSecurity.setImportNeedPassword}
                  setImportPassword={dataSecurity.setImportPassword}
                  setImportFilePath={dataSecurity.setImportFilePath}
                  setImportResult={dataSecurity.setImportResult}
                  handleImport={dataSecurity.handleImport}
                  importNeedPassword={dataSecurity.importNeedPassword}
                  importPassword={dataSecurity.importPassword}
                  importFilePath={dataSecurity.importFilePath}
                  exportResult={dataSecurity.exportResult}
                  importResult={dataSecurity.importResult}
                  clearDataConfirm={dataSecurity.clearDataConfirm}
                  handleClearAllData={dataSecurity.handleClearAllData}
                  clearing={dataSecurity.clearing}
                  setClearDataConfirm={dataSecurity.setClearDataConfirm}
                  setClearDataResult={dataSecurity.setClearDataResult}
                  clearDataResult={dataSecurity.clearDataResult}
                />
              </div>
            )}

            {activeTab === 'dataSecurity' && (
              <div className="settings-anchor-target" data-settings-anchor={SETTINGS_SEARCH_ANCHOR.security}>
                <DataSecuritySecuritySection
                  t={t}
                  lockHasPassword={dataSecurity.lockHasPassword}
                  lockOldPassword={dataSecurity.lockOldPassword}
                  setLockOldPassword={dataSecurity.setLockOldPassword}
                  lockNewPassword={dataSecurity.lockNewPassword}
                  setLockNewPassword={dataSecurity.setLockNewPassword}
                  lockConfirmPassword={dataSecurity.lockConfirmPassword}
                  setLockConfirmPassword={dataSecurity.setLockConfirmPassword}
                  lockError={dataSecurity.lockError}
                  setLockError={dataSecurity.setLockError}
                  lockSuccess={dataSecurity.lockSuccess}
                  setLockSuccess={dataSecurity.setLockSuccess}
                  setLockHasPassword={dataSecurity.setLockHasPassword}
                />
              </div>
            )}

            {activeTab === 'integrations' && (
              <div className="settings-anchor-target" data-settings-anchor={SETTINGS_SEARCH_ANCHOR.integrationsShare}>
                <IntegrationsShareSection
                  t={t}
                  shareConfig={integrations.shareConfig}
                  setShareConfig={integrations.setShareConfig}
                  shareTesting={integrations.shareTesting}
                  setShareTesting={integrations.setShareTesting}
                  shareTestResult={integrations.shareTestResult}
                  setShareTestResult={integrations.setShareTestResult}
                  collapsed={integrations.collapsedSections.share}
                  onToggle={() => integrations.toggleSection('share')}
                />
              </div>
            )}

            {activeTab === 'about' && (
              <div className="settings-anchor-target" data-settings-anchor={SETTINGS_SEARCH_ANCHOR.about}>
                <AboutSection
                  t={t}
                  appVersion={appVersion}
                  aboutUpdateVersion={aboutUpdateVersion}
                  aboutUpdateRef={aboutUpdateRef}
                  aboutUpdateStatus={aboutUpdateStatus}
                  aboutDownloadPercent={aboutDownloadPercent}
                  aboutUpdateError={aboutUpdateError}
                  onCheckUpdate={handleCheckUpdate}
                  onDownloadAndRestart={handleDownloadAndRestart}
                  onRelaunchAfterUpdate={handleRelaunchAfterUpdate}
                />
              </div>
            )}
          </div>
        </div>

        <div className="settings-footer">
          {settingsSaveError && (
            <span className="setting-status error settings-footer-error" role="alert">
              {settingsSaveError}
            </span>
          )}
          {integrations.hasUnsavedChanges && !settingsSaveError && (
            <span className="setting-status settings-footer-unsaved" role="status">
              {t('settings.unsavedChangesHint')}
            </span>
          )}
          <button type="button" onClick={handleClose} disabled={isBusy} className="cancel-btn">
            {t('settings.close')}
          </button>
          {(activeTab === 'integrations' || integrations.hasUnsavedChanges) && (
            <button
              type="button"
              onClick={handleIntegrationsSave}
              disabled={!configsLoaded || isSavingIntegrations}
              className="save-btn"
            >
              {t('settings.save')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default Settings;
