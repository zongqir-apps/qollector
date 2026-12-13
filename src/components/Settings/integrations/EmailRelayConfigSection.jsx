import CollapsibleSection from '../primitives/CollapsibleSection';
import SettingToggleRow from '../primitives/SettingToggleRow';
import SecretInput from '../primitives/SecretInput';

function EmailRelayConfigSection({
  t,
  emailRelayConfig,
  setEmailRelayConfig,
  emailRelayTesting,
  emailRelayTestResult,
  showEmailPassword,
  setShowEmailPassword,
  collapsed,
  onToggleSection,
  onToggleEmailRelayEnabled,
  handleEmailRelayTest,
}) {
  return (
    <>
      <SettingToggleRow
        label={t('settings.emailRelay.title')}
        description={t('settings.emailRelay.desc')}
        checked={emailRelayConfig?.enabled || false}
        onChange={(checked) => onToggleEmailRelayEnabled(checked)}
      />
      {emailRelayConfig?.enabled && (
        <CollapsibleSection
          title={t('settings.emailRelay.configTitle')}
          collapsed={collapsed}
          onToggle={onToggleSection}
          wrapInContent
        >
          <div className="setting-item">
            <label htmlFor="settings-email-smtp-host">{t('settings.emailRelay.smtpHost')}</label>
            <input
              id="settings-email-smtp-host"
              type="text"
              value={emailRelayConfig.smtp_host}
              onChange={(e) => setEmailRelayConfig({ ...emailRelayConfig, smtp_host: e.target.value })}
              placeholder="mail.company.com / 10.x.x.x"
              className="setting-input"
            />
          </div>
          <div className="setting-item-row setting-two-col">
            <div className="setting-item setting-flex-1">
              <label htmlFor="settings-email-smtp-port">{t('settings.emailRelay.smtpPort')}</label>
              <input
                id="settings-email-smtp-port"
                type="number"
                min={0}
                max={65535}
                value={emailRelayConfig.smtp_port || ''}
                placeholder={t('common.defaultPortPlaceholder', {
                  port: emailRelayConfig.encryption === 'tls' ? 465 : emailRelayConfig.encryption === 'starttls' ? 587 : 25,
                })}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '') {
                    setEmailRelayConfig({ ...emailRelayConfig, smtp_port: 0 });
                    return;
                  }
                  const parsed = parseInt(raw, 10);
                  const clamped = Number.isFinite(parsed)
                    ? Math.max(0, Math.min(65535, parsed))
                    : 0;
                  setEmailRelayConfig({ ...emailRelayConfig, smtp_port: clamped });
                }}
                className="setting-input"
              />
            </div>
            <div className="setting-item setting-flex-1">
              <label htmlFor="settings-email-encryption">{t('settings.emailRelay.encryption')}</label>
              <select
                id="settings-email-encryption"
                value={emailRelayConfig.encryption}
                onChange={(e) => {
                  const newEnc = e.target.value;
                  const defaultPort = newEnc === 'tls' ? 465 : newEnc === 'starttls' ? 587 : 25;
                  setEmailRelayConfig({
                    ...emailRelayConfig,
                    encryption: newEnc,
                    smtp_port: defaultPort,
                  });
                }}
                className="setting-select"
              >
                <option value="none">{t('settings.emailRelay.encNone')}</option>
                <option value="starttls">STARTTLS</option>
                <option value="tls">SSL/TLS</option>
              </select>
            </div>
          </div>
          <div className="setting-item">
            <label htmlFor="settings-email-from">{t('settings.emailRelay.fromAddress')}</label>
            <input
              id="settings-email-from"
              type="email"
              value={emailRelayConfig.from_address}
              onChange={(e) => setEmailRelayConfig({ ...emailRelayConfig, from_address: e.target.value })}
              placeholder="myname@company.com"
              className="setting-input"
            />
          </div>
          <div className="setting-item-row setting-two-col">
            <div className="setting-item setting-flex-1">
              <label htmlFor="settings-email-username">{t('settings.emailRelay.username')}</label>
              <input
                id="settings-email-username"
                type="text"
                value={emailRelayConfig.username}
                onChange={(e) => setEmailRelayConfig({ ...emailRelayConfig, username: e.target.value })}
                placeholder={t('settings.emailRelay.usernamePlaceholder')}
                className="setting-input"
              />
            </div>
            <div className="setting-item setting-flex-1">
              <label htmlFor="settings-email-password">{t('settings.emailRelay.password')}</label>
              <SecretInput
                id="settings-email-password"
                value={emailRelayConfig.password}
                onChange={(nextPassword) => {
                  let normalized = nextPassword;
                  if (emailRelayConfig.password === '••••••••') {
                    if (nextPassword.startsWith('••••••••')) {
                      normalized = nextPassword.slice('••••••••'.length);
                    } else if (nextPassword.length < '••••••••'.length && /^[•]*$/.test(nextPassword)) {
                      normalized = '';
                    }
                  }
                  setEmailRelayConfig({ ...emailRelayConfig, password: normalized });
                }}
                placeholder={t('settings.emailRelay.passwordPlaceholder')}
                show={showEmailPassword && emailRelayConfig.password !== '••••••••'}
                onToggleShow={() => {
                  if (emailRelayConfig.password === '••••••••') return;
                  setShowEmailPassword(!showEmailPassword);
                }}
                showLabel={t('settings.secret.show')}
                hideLabel={t('settings.secret.hide')}
              />
            </div>
          </div>
          <SettingToggleRow
            className="sg-row setting-toggle-row setting-toggle-row-flush"
            label={t('settings.emailRelay.sendToSelfDefault')}
            description={t('settings.emailRelay.sendToSelfDesc')}
            checked={emailRelayConfig.send_to_self_by_default}
            onChange={(checked) => setEmailRelayConfig({ ...emailRelayConfig, send_to_self_by_default: checked })}
          />
          <div className="setting-actions">
            <button type="button" onClick={handleEmailRelayTest} disabled={emailRelayTesting} className="test-btn">
              {emailRelayTesting ? t('settings.testing') : t('settings.emailRelay.testBtn')}
            </button>
            {emailRelayTestResult && (
              <span className={`test-result ${emailRelayTestResult.success ? 'success' : 'error'}`} role="status">
                {emailRelayTestResult.message}
              </span>
            )}
          </div>
        </CollapsibleSection>
      )}
    </>
  );
}

export default EmailRelayConfigSection;
