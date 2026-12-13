import CollapsibleSection from '../primitives/CollapsibleSection';
import SettingToggleRow from '../primitives/SettingToggleRow';
import SecretInput from '../primitives/SecretInput';

const OCR_PROVIDERS = ['Native', 'Local', 'SiliconFlow', 'DeepSeek'];

function OcrConfigSection({
  t,
  ocrConfig,
  setOcrConfig,
  collapsed,
  onToggleSection,
  currentOcrApiKey,
  setCurrentOcrApiKey,
  currentOcrModel,
  setCurrentOcrModel,
  showOcrApiKey,
  setShowOcrApiKey,
  handleOcrTest,
  ocrTesting,
  ocrTestResult,
}) {
  return (
    <CollapsibleSection
      title={t('settings.tabs.ocr')}
      collapsed={collapsed}
      onToggle={onToggleSection}
      wrapInContent
    >
      <div className="setting-group">
        <SettingToggleRow
          label={t('settings.ocr.autoOcr')}
          checked={ocrConfig.auto_ocr}
          onChange={(checked) => setOcrConfig({ ...ocrConfig, auto_ocr: checked })}
        />
      </div>

      <div className="setting-item">
        <label htmlFor="settings-ocr-provider">{t('settings.ocr.provider')}</label>
        <select
          id="settings-ocr-provider"
          value={ocrConfig.current_provider}
          onChange={(e) => {
            setOcrConfig({
              ...ocrConfig,
              current_provider: e.target.value,
            });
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
          <label htmlFor="settings-ocr-api-key">{t('settings.ocr.apiKey')}</label>
          <SecretInput
            id="settings-ocr-api-key"
            value={currentOcrApiKey}
            onChange={setCurrentOcrApiKey}
            placeholder={t('settings.ocr.apiKeyPlaceholder')}
            show={showOcrApiKey}
            onToggleShow={() => setShowOcrApiKey(!showOcrApiKey)}
            showLabel={t('settings.secret.show')}
            hideLabel={t('settings.secret.hide')}
            onlyToggleWhenNonEmpty
          />
        </div>
      )}

      {['SiliconFlow', 'DeepSeek'].includes(ocrConfig.current_provider) && (
        <div className="setting-item">
          <label htmlFor="settings-ocr-model">{t('settings.ocr.model')}</label>
          <input
            id="settings-ocr-model"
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
          <span className={`test-result ${ocrTestResult.success ? 'success' : 'error'}`} role="status">
            {ocrTestResult.message}
          </span>
        )}
      </div>
    </CollapsibleSection>
  );
}

export default OcrConfigSection;
