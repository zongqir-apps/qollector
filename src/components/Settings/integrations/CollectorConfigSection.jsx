import { Eye, EyeOff, ChevronDown, ChevronRight } from 'lucide-react';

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
      <label className="sg-row setting-toggle-row">
        <span className="toggle-label-group">
          <span className="toggle-label">{t('settings.collector.title')}</span>
          <span className="toggle-desc">{t('settings.collector.privacyHint')}</span>
        </span>
        <span className="toggle-switch">
          <input
            type="checkbox"
            checked={collectorConfig.enabled}
            onChange={(e) => onToggleCollectorEnabled(e.target.checked)}
          />
          <span className="toggle-slider" />
        </span>
      </label>
      {collectorConfig.enabled && (
        <div className="settings-content">
          <div className="setting-group-title section-title collapsible-title" onClick={onToggleSection}>
            {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
            {t('settings.collector.title')}
          </div>
          {!collapsed && (
            <>
              <div className="setting-item">
                <label>{t('settings.collector.endpoint')}</label>
                <input
                  type="url"
                  value={collectorConfig.endpoint}
                  onChange={(e) => setCollectorConfig({ ...collectorConfig, endpoint: e.target.value })}
                  placeholder={t('settings.collector.endpointPlaceholder')}
                  className="setting-input"
                />
              </div>
              <div className="setting-item">
                <label>{t('settings.collector.token')}</label>
                <div className="password-input-wrapper">
                  <input
                    type={showCollectorToken ? 'text' : 'password'}
                    value={collectorConfig.token}
                    onChange={(e) => setCollectorConfig({ ...collectorConfig, token: e.target.value })}
                    placeholder={t('settings.collector.tokenPlaceholder')}
                    className="setting-input"
                  />
                  <button type="button" onClick={() => setShowCollectorToken(!showCollectorToken)} className="password-toggle-btn">
                    {showCollectorToken ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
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
                {collectorTestResult && <span className={`test-result ${collectorTestResult.success ? 'success' : 'error'}`}>{collectorTestResult.message}</span>}
                {collectorSyncResult && <span className={`test-result ${collectorSyncResult.success ? 'success' : 'error'}`}>{collectorSyncResult.message}</span>}
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

export default CollectorConfigSection;
