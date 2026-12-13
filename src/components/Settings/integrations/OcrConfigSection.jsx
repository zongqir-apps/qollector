import { Eye, EyeOff, ChevronDown, ChevronRight } from 'lucide-react';

const OCR_PROVIDERS = ['Native', 'Local', 'SiliconFlow', 'DeepSeek'];

function OcrConfigSection({
  t,
  ocrConfig,
  setOcrConfig,
  collapsed,
  onToggleSection,
  currentOcrApiKey,
  setCurrentOcrApiKey,
  currentOcrApiSecret,
  setCurrentOcrApiSecret,
  currentOcrModel,
  setCurrentOcrModel,
  showOcrApiKey,
  setShowOcrApiKey,
  handleOcrTest,
  ocrTesting,
  ocrTestResult,
}) {
  return (
    <div className="settings-content">
      <div className="setting-group-title section-title collapsible-title" onClick={onToggleSection}>
        {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
        {t('settings.tabs.ocr')}
      </div>
      {!collapsed && (
        <>
          <div className="setting-group">
            <label className="sg-row setting-toggle-row">
              <span className="toggle-label-group">
                <span className="toggle-label">{t('settings.ocr.autoOcr')}</span>
              </span>
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  checked={ocrConfig.auto_ocr}
                  onChange={(e) => setOcrConfig({ ...ocrConfig, auto_ocr: e.target.checked })}
                />
                <span className="toggle-slider" />
              </span>
            </label>
          </div>

          <div className="setting-item">
            <label>{t('settings.ocr.provider')}</label>
            <select
              value={ocrConfig.current_provider}
              onChange={(e) => {
                const oldProviderKey = ocrConfig.current_provider.toLowerCase();
                const updatedCredentials = {
                  ...ocrConfig.credentials,
                  [oldProviderKey]: {
                    api_key: currentOcrApiKey || null,
                    api_secret: currentOcrApiSecret || null,
                    model: currentOcrModel || null,
                  },
                };
                const newProviderKey = e.target.value.toLowerCase();
                const newCreds = updatedCredentials[newProviderKey];

                setOcrConfig({
                  ...ocrConfig,
                  current_provider: e.target.value,
                  credentials: updatedCredentials,
                });
                setCurrentOcrApiKey(newCreds?.api_key || '');
                setCurrentOcrApiSecret(newCreds?.api_secret || '');
                setCurrentOcrModel(newCreds?.model || '');
              }}
              className="setting-select"
            >
              {OCR_PROVIDERS.map((provider) => (
                <option key={provider} value={provider}>
                  {t(`settings.ocr.providers.${provider}`)}
                </option>
              ))}
            </select>
          </div>

          {!['Native', 'Local'].includes(ocrConfig.current_provider) && (
            <div className="setting-item">
              <label>{t('settings.ocr.apiKey')}</label>
              <div className="password-input-wrapper">
                <input
                  type={showOcrApiKey ? 'text' : 'password'}
                  value={currentOcrApiKey}
                  onChange={(e) => setCurrentOcrApiKey(e.target.value)}
                  placeholder={t('settings.ocr.apiKeyPlaceholder')}
                  className="setting-input"
                />
                {currentOcrApiKey && (
                  <button
                    type="button"
                    onClick={() => setShowOcrApiKey(!showOcrApiKey)}
                    className="password-toggle-btn"
                  >
                    {showOcrApiKey ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                )}
              </div>
            </div>
          )}

          {['SiliconFlow', 'DeepSeek'].includes(ocrConfig.current_provider) && (
            <div className="setting-item">
              <label>{t('settings.ocr.model')}</label>
              <input
                type="text"
                value={currentOcrModel}
                onChange={(e) => setCurrentOcrModel(e.target.value)}
                placeholder={ocrConfig.current_provider === 'SiliconFlow' ? 'Qwen/Qwen3-VL-32B-Instruct' : 'deepseek-ai/DeepSeek-VL2'}
                className="setting-input"
              />
              <small className="setting-hint">
                {t('settings.ocr.modelHint')}
              </small>
            </div>
          )}

          {ocrConfig.current_provider === 'Native' && (
            <div className="setting-item">
              <div className="info-box">
                <span>{t('settings.ocr.nativeInfo')}</span>
              </div>
            </div>
          )}

          <div className="setting-actions">
            <button type="button" onClick={handleOcrTest} disabled={ocrTesting} className="test-btn">
              {ocrTesting ? t('settings.testing') : t('settings.test')}
            </button>
            {ocrTestResult && (
              <span className={`test-result ${ocrTestResult.success ? 'success' : 'error'}`}>
                {ocrTestResult.message}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default OcrConfigSection;
