import CollapsibleSection from '../primitives/CollapsibleSection';
import SettingToggleRow from '../primitives/SettingToggleRow';
import SecretInput from '../primitives/SecretInput';

function formatSyncTime(timestamp) {
  if (!timestamp) return null;
  const date = new Date(timestamp * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

function CollectorConfigSection({
  t,
  collectorConfig,
  setCollectorConfig,
  collectorTesting,
  collectorTestResult,
  collectorStatus,
  collectorSyncing,
  collectorSyncResult,
  showCollectorToken,
  setShowCollectorToken,
  collapsed,
  onToggleSection,
  onToggleCollectorEnabled,
  handleCollectorTest,
  handleCollectorSync,
}) {
  const lastSync = formatSyncTime(collectorStatus.last_sync_at);

  return (
    <>
      <SettingToggleRow
        label={t('settings.collector.title')}
        description={t('settings.collector.privacyHint')}
        checked={collectorConfig.enabled}
        onChange={(checked) => onToggleCollectorEnabled(checked)}
      />
      {collectorConfig.enabled && (
        <CollapsibleSection
          title={t('settings.collector.title')}
          collapsed={collapsed}
          onToggle={onToggleSection}
          wrapInContent
        >
          <div className="setting-item">
            <label htmlFor="settings-collector-endpoint">{t('settings.collector.endpoint')}</label>
            <input
              id="settings-collector-endpoint"
              type="url"
              value={collectorConfig.endpoint}
              onChange={(e) => setCollectorConfig({ ...collectorConfig, endpoint: e.target.value })}
              placeholder={t('settings.collector.endpointPlaceholder')}
              className="setting-input"
            />
          </div>
          <div className="setting-item">
            <label htmlFor="settings-collector-token">{t('settings.collector.token')}</label>
            <SecretInput
              id="settings-collector-token"
              value={collectorConfig.token}
              onChange={(token) => setCollectorConfig({ ...collectorConfig, token })}
              placeholder={t('settings.collector.tokenPlaceholder')}
              show={showCollectorToken}
              onToggleShow={() => setShowCollectorToken(!showCollectorToken)}
              showLabel={t('settings.secret.show')}
              hideLabel={t('settings.secret.hide')}
            />
          </div>
          <div className="setting-item"><div className="info-box">{t('settings.collector.privacyWarning')}</div></div>
          <div className="collector-upload-status" aria-live="polite">
            <span>{t('settings.collector.todayUploaded')}: <strong>{collectorStatus.today_uploaded}</strong></span>
            <span>{t('settings.collector.pending')}: <strong>{collectorStatus.pending}</strong></span>
            <span className="collector-last-sync">
              {t('settings.collector.lastSync')}: <strong>{lastSync || t('settings.collector.noSyncRecord')}</strong>
            </span>
          </div>
          <div className="setting-actions collector-actions">
            <button type="button" onClick={handleCollectorTest} disabled={collectorTesting} className="test-btn">
              {collectorTesting ? t('settings.testing') : t('settings.collector.test')}
            </button>
            <button type="button" onClick={handleCollectorSync} disabled={collectorSyncing} className="test-btn">
              {collectorSyncing ? t('settings.collector.syncing') : t('settings.collector.syncNow')}
            </button>
            {collectorTestResult && (
              <span className={`test-result ${collectorTestResult.success ? 'success' : 'error'}`} role="status">
                {collectorTestResult.message}
              </span>
            )}
            {collectorSyncResult && (
              <span className={`test-result ${collectorSyncResult.success ? 'success' : 'error'}`} role="status">
                {collectorSyncResult.message}
              </span>
            )}
          </div>
        </CollapsibleSection>
      )}
    </>
  );
}

export default CollectorConfigSection;
