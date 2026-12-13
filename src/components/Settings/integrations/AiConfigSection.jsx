import { RefreshCw, ArrowRight } from 'lucide-react';
import { SUPPORTED_SOURCE_LANGUAGES, SUPPORTED_TRANSLATION_LANGUAGES } from '../../../utils/translationHelpers';
import CollapsibleSection from '../primitives/CollapsibleSection';
import SettingToggleRow from '../primitives/SettingToggleRow';
import SecretInput from '../primitives/SecretInput';

const AI_PROVIDERS = ['SiliconFlow', 'Volcano', 'Alibaba', 'OpenAI', 'Gemini', 'Custom'];

function AiConfigSection({
  t,
  aiConfig,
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

  const providerValue = getAiProviderValue();

  return (
    <CollapsibleSection
      title={t('settings.tabs.ai')}
      collapsed={collapsed}
      onToggle={onToggleSection}
    >
      <div className="setting-item">
        <label htmlFor="settings-ai-provider">{t('settings.ai.provider')}</label>
        <select
          id="settings-ai-provider"
          value={providerValue}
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

      {providerValue === 'Custom' && (
        <>
          <div className="setting-item">
            <label htmlFor="settings-ai-custom-name">{t('settings.ai.customName')}</label>
            <input
              id="settings-ai-custom-name"
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder={t('settings.ai.customNamePlaceholder')}
              className="setting-input"
            />
          </div>
          <div className="setting-item">
            <label htmlFor="settings-ai-custom-url">{t('settings.ai.customUrl')}</label>
            <input
              id="settings-ai-custom-url"
              type="text"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder={t('settings.ai.customUrlPlaceholder')}
              className="setting-input"
            />
          </div>
        </>
      )}

      <div className="setting-item">
        <label htmlFor="settings-ai-api-key">{t('settings.ai.apiKey')}</label>
        <SecretInput
          id="settings-ai-api-key"
          value={currentAiApiKey}
          onChange={setCurrentAiApiKey}
          placeholder={t('settings.ai.apiKeyPlaceholder')}
          show={showAiApiKey}
          onToggleShow={() => setShowAiApiKey(!showAiApiKey)}
          showLabel={t('settings.secret.show')}
          hideLabel={t('settings.secret.hide')}
          onlyToggleWhenNonEmpty
        />
      </div>

      <div className="setting-item">
        <label htmlFor="settings-ai-model">{t('settings.ai.model')}</label>
        {providerValue === 'Volcano' ? (
          <>
            <input
              id="settings-ai-model"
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
            <div className="setting-model-picker-row">
              {modelInputMode === 'select' ? (
                <select
                  id="settings-ai-model"
                  value={availableModels.includes(currentAiModel) ? currentAiModel : ''}
                  onChange={(e) => setCurrentAiModel(e.target.value)}
                  className="setting-select setting-flex-1"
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
                  id="settings-ai-model"
                  type="text"
                  value={currentAiModel}
                  onChange={(e) => setCurrentAiModel(e.target.value)}
                  placeholder={t('settings.ai.modelPlaceholder')}
                  className="setting-input setting-flex-1"
                />
              )}
              <button
                type="button"
                onClick={() => setModelInputMode(modelInputMode === 'select' ? 'input' : 'select')}
                className="test-btn setting-icon-action-btn"
                title={modelInputMode === 'select' ? t('settings.ai.manualInput') : t('settings.ai.selectFromList')}
                aria-label={modelInputMode === 'select' ? t('settings.ai.manualInput') : t('settings.ai.selectFromList')}
              >
                {modelInputMode === 'select' ? '✏️' : '📋'}
              </button>
              <button
                type="button"
                onClick={handleRefreshModels}
                disabled={refreshingModels}
                className="test-btn setting-icon-action-btn"
                title={t('settings.ai.refreshModels')}
                aria-label={t('settings.ai.refreshModels')}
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

      <div className="setting-subgroup-title">
        {t('settings.ai.autoTranslate.title')}
      </div>
      <div className="setting-group setting-group-compact">
        <SettingToggleRow
          label={t('settings.ai.autoTranslate.enabled')}
          description={t('settings.ai.autoTranslate.description')}
          checked={Boolean(aiConfig.auto_translate_enabled)}
          onChange={(checked) => onToggleAutoTranslateEnabled(checked)}
        />
      </div>

      {aiConfig.auto_translate_enabled && (
        <div className="setting-item auto-translate-row">
          <label>{t('settings.ai.autoTranslate.direction')}</label>
          <div className="auto-translate-lang-row">
            <select
              value={aiConfig.auto_translate_source_lang || 'en'}
              onChange={(e) => onChangeAutoTranslateSourceLang(e.target.value)}
              className="setting-select auto-translate-lang-select"
              aria-label={t('settings.ai.autoTranslate.direction')}
            >
              {SUPPORTED_SOURCE_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {t(lang.labelKey)}
                </option>
              ))}
            </select>
            <ArrowRight size={16} className="auto-translate-arrow" aria-hidden="true" />
            <select
              value={aiConfig.auto_translate_target_lang || 'zh-CN'}
              onChange={(e) => onChangeAutoTranslateTargetLang(e.target.value)}
              className="setting-select auto-translate-lang-select"
              aria-label={t('settings.ai.autoTranslate.direction')}
            >
              {SUPPORTED_TRANSLATION_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {t(lang.labelKey)}
                </option>
              ))}
            </select>
          </div>
          <small className="setting-hint">
            {t('settings.ai.autoTranslate.hint')}
          </small>
        </div>
      )}

      <div className="setting-actions">
        <button type="button" onClick={handleAiTest} disabled={aiTesting} className="test-btn">
          {aiTesting ? t('settings.testing') : t('settings.test')}
        </button>
        {aiTestResult && (
          <span className={`test-result ${aiTestResult.success ? 'success' : 'error'}`} role="status">
            {aiTestResult.message}
          </span>
        )}
      </div>
    </CollapsibleSection>
  );
}

export default AiConfigSection;
