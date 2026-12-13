import { Eye, EyeOff, ChevronDown, ChevronRight, RefreshCw, ArrowRight } from 'lucide-react';
import { SUPPORTED_SOURCE_LANGUAGES, SUPPORTED_TRANSLATION_LANGUAGES } from '../../../utils/translationHelpers';

const AI_PROVIDERS = ['SiliconFlow', 'Volcano', 'Alibaba', 'OpenAI', 'Gemini', 'Custom'];

function AiConfigSection({
  t,
  aiConfig,
  setAiConfig,
  collapsed,
  onToggleSection,
  getAiProviderValue,
  handleAiProviderChange,
  customName,
  setCustomName,
  customUrl,
  setCustomUrl,
  currentAiApiKey,
  setCurrentAiApiKey,
  currentAiModel,
  setCurrentAiModel,
  showAiApiKey,
  setShowAiApiKey,
  availableModels,
  modelInputMode,
  setModelInputMode,
  handleRefreshModels,
  refreshingModels,
  refreshModelsResult,
  onToggleAutoTranslateEnabled,
  onChangeAutoTranslateSourceLang,
  onChangeAutoTranslateTargetLang,
  handleAiTest,
  aiTesting,
  aiTestResult,
}) {
  if (!aiConfig.enabled) return null;

  return (
    <>
      <div className="setting-group-title section-title collapsible-title" onClick={onToggleSection}>
        {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
        {t('settings.tabs.ai')}
      </div>
      {!collapsed && (
        <>
          <div className="setting-item">
            <label>{t('settings.ai.provider')}</label>
            <select
              value={getAiProviderValue()}
              onChange={(e) => handleAiProviderChange(e.target.value)}
              className="setting-select"
            >
              {AI_PROVIDERS.map((provider) => (
                <option key={provider} value={provider}>
                  {t(`settings.ai.providers.${provider}`)}
                </option>
              ))}
            </select>
          </div>

          {getAiProviderValue() === 'Custom' && (
            <>
              <div className="setting-item">
                <label>{t('settings.ai.customName')}</label>
                <input
                  type="text"
                  value={customName}
                  onChange={(e) => {
                    setCustomName(e.target.value);
                    const currentCustom = typeof aiConfig.current_provider === 'object' && aiConfig.current_provider.Custom
                      ? aiConfig.current_provider.Custom
                      : { name: customName, base_url: customUrl };
                    setAiConfig({
                      ...aiConfig,
                      current_provider: {
                        Custom: { ...currentCustom, name: e.target.value },
                      },
                    });
                  }}
                  placeholder={t('settings.ai.customNamePlaceholder')}
                  className="setting-input"
                />
              </div>
              <div className="setting-item">
                <label>{t('settings.ai.customUrl')}</label>
                <input
                  type="text"
                  value={customUrl}
                  onChange={(e) => {
                    setCustomUrl(e.target.value);
                    const currentCustom = typeof aiConfig.current_provider === 'object' && aiConfig.current_provider.Custom
                      ? aiConfig.current_provider.Custom
                      : { name: customName, base_url: customUrl };
                    setAiConfig({
                      ...aiConfig,
                      current_provider: {
                        Custom: { ...currentCustom, base_url: e.target.value },
                      },
                    });
                  }}
                  placeholder={t('settings.ai.customUrlPlaceholder')}
                  className="setting-input"
                />
              </div>
            </>
          )}

          <div className="setting-item">
            <label>{t('settings.ai.apiKey')}</label>
            <div className="password-input-wrapper">
              <input
                type={showAiApiKey ? 'text' : 'password'}
                value={currentAiApiKey}
                onChange={(e) => setCurrentAiApiKey(e.target.value)}
                placeholder={t('settings.ai.apiKeyPlaceholder')}
                className="setting-input"
              />
              {currentAiApiKey && (
                <button
                  type="button"
                  onClick={() => setShowAiApiKey(!showAiApiKey)}
                  className="password-toggle-btn"
                >
                  {showAiApiKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              )}
            </div>
          </div>

          <div className="setting-item">
            <label>{t('settings.ai.model')}</label>
            {getAiProviderValue() === 'Volcano' ? (
              <>
                <input
                  type="text"
                  value={currentAiModel}
                  onChange={(e) => setCurrentAiModel(e.target.value)}
                  placeholder={t('settings.ai.modelPlaceholder')}
                  className="setting-input"
                />
                <small className="setting-hint">
                  {t('settings.ai.volcanoModelHint')}
                </small>
              </>
            ) : (
              <>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  {modelInputMode === 'select' ? (
                    <select
                      value={availableModels.includes(currentAiModel) ? currentAiModel : ''}
                      onChange={(e) => setCurrentAiModel(e.target.value)}
                      className="setting-select"
                      style={{ flex: 1 }}
                    >
                      {!availableModels.includes(currentAiModel) && currentAiModel && (
                        <option value="" disabled>{currentAiModel}</option>
                      )}
                      {availableModels.map((model) => (
                        <option key={model} value={model}>{model}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={currentAiModel}
                      onChange={(e) => setCurrentAiModel(e.target.value)}
                      placeholder={t('settings.ai.modelPlaceholder')}
                      className="setting-input"
                      style={{ flex: 1 }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setModelInputMode(modelInputMode === 'select' ? 'input' : 'select')}
                    className="test-btn"
                    title={modelInputMode === 'select' ? t('settings.ai.manualInput') : t('settings.ai.selectFromList')}
                    style={{ padding: '6px 8px', minWidth: 'auto', flexShrink: 0, fontSize: '12px' }}
                  >
                    {modelInputMode === 'select' ? '✏️' : '📋'}
                  </button>
                  <button
                    type="button"
                    onClick={handleRefreshModels}
                    disabled={refreshingModels}
                    className="test-btn"
                    title={t('settings.ai.refreshModels')}
                    style={{ padding: '6px 8px', minWidth: 'auto', flexShrink: 0 }}
                  >
                    <RefreshCw size={14} className={refreshingModels ? 'spin-animation' : ''} />
                  </button>
                </div>
                {refreshModelsResult && (
                  <small className={`setting-hint ${refreshModelsResult.success ? 'success' : 'error'}`}>
                    {refreshModelsResult.message}
                  </small>
                )}
                {refreshingModels && (
                  <small className="setting-hint">{t('settings.ai.refreshing')}</small>
                )}
              </>
            )}
          </div>

          <div className="setting-subgroup-title" style={{ marginTop: '16px', marginBottom: '8px', fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)' }}>
            {t('settings.ai.autoTranslate.title')}
          </div>
          <div className="setting-group" style={{ marginBottom: '12px' }}>
            <label className="sg-row setting-toggle-row">
              <span className="toggle-label-group">
                <span className="toggle-label">{t('settings.ai.autoTranslate.enabled')}</span>
                <span className="toggle-description" style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  {t('settings.ai.autoTranslate.description')}
                </span>
              </span>
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  checked={Boolean(aiConfig.auto_translate_enabled)}
                  onChange={(e) => onToggleAutoTranslateEnabled(e.target.checked)}
                />
                <span className="toggle-slider" />
              </span>
            </label>
          </div>

          {aiConfig.auto_translate_enabled && (
            <div className="setting-item auto-translate-row" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label>{t('settings.ai.autoTranslate.direction')}</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <select
                  value={aiConfig.auto_translate_source_lang || 'en'}
                  onChange={(e) => onChangeAutoTranslateSourceLang(e.target.value)}
                  className="setting-select"
                  style={{ flex: 1, minWidth: '120px' }}
                >
                  {SUPPORTED_SOURCE_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {t(lang.labelKey)}
                    </option>
                  ))}
                </select>
                <ArrowRight size={16} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                <select
                  value={aiConfig.auto_translate_target_lang || 'zh-CN'}
                  onChange={(e) => onChangeAutoTranslateTargetLang(e.target.value)}
                  className="setting-select"
                  style={{ flex: 1, minWidth: '120px' }}
                >
                  {SUPPORTED_TRANSLATION_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {t(lang.labelKey)}
                    </option>
                  ))}
                </select>
              </div>
              <small className="setting-hint" style={{ color: 'var(--text-secondary)', marginTop: '4px' }}>
                {t('settings.ai.autoTranslate.hint')}
              </small>
            </div>
          )}

          <div className="setting-actions">
            <button type="button" onClick={handleAiTest} disabled={aiTesting} className="test-btn">
              {aiTesting ? t('settings.testing') : t('settings.test')}
            </button>
            {aiTestResult && (
              <span className={`test-result ${aiTestResult.success ? 'success' : 'error'}`}>
                {aiTestResult.message}
              </span>
            )}
          </div>
        </>
      )}
    </>
  );
}

export default AiConfigSection;
