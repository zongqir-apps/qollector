import FeatureModulesSection from './integrations/FeatureModulesSection';
import CollectorConfigSection from './integrations/CollectorConfigSection';
import EmailRelayConfigSection from './integrations/EmailRelayConfigSection';
import AiConfigSection from './integrations/AiConfigSection';
import OcrConfigSection from './integrations/OcrConfigSection';
import McpConfigSection from './integrations/McpConfigSection';

function IntegrationsCoreSection({
  t,
  generalConfig,
  patchGeneralConfig,
  aiConfig,
  ocrConfig,
  mcpConfig,
  collectorConfig,
  setCollectorConfig,
  collectorTesting,
  collectorTestResult,
  collectorStatus,
  collectorSyncing,
  collectorSyncResult,
  showCollectorToken,
  setShowCollectorToken,
  actualMcpPort,
  collapsedSections,
  toggleSection,
  onToggleAiEnabled,
  onToggleAutoTranslateEnabled,
  onChangeAutoTranslateSourceLang,
  onChangeAutoTranslateTargetLang,
  onToggleMcpEnabled,
  onToggleCollectorEnabled,
  handleCollectorTest,
  handleCollectorSync,
  emailRelayConfig,
  setEmailRelayConfig,
  emailRelayTesting,
  emailRelayTestResult,
  showEmailPassword,
  setShowEmailPassword,
  onToggleEmailRelayEnabled,
  handleEmailRelayTest,
  getAiProviderValue,
  handleAiProviderChange,
  customName,
  setCustomName,
  customUrl,
  setCustomUrl,
  setAiConfig,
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
  handleAiTest,
  aiTesting,
  aiTestResult,
  currentOcrApiKey,
  setCurrentOcrApiKey,
  currentOcrApiSecret,
  setCurrentOcrApiSecret,
  currentOcrModel,
  setCurrentOcrModel,
  showOcrApiKey,
  setShowOcrApiKey,
  setOcrConfig,
  handleOcrTest,
  ocrTesting,
  ocrTestResult,
  setMcpConfig,
  getWheelNextNumber,
  copySuccess,
  setCopySuccess,
}) {
  return (
    <>
      <div className="settings-content">
        <FeatureModulesSection
          t={t}
          generalConfig={generalConfig}
          patchGeneralConfig={patchGeneralConfig}
          aiConfig={aiConfig}
          mcpConfig={mcpConfig}
          onToggleAiEnabled={onToggleAiEnabled}
          onToggleMcpEnabled={onToggleMcpEnabled}
        />
        <CollectorConfigSection
          t={t}
          collectorConfig={collectorConfig}
          setCollectorConfig={setCollectorConfig}
          collectorTesting={collectorTesting}
          collectorTestResult={collectorTestResult}
          collectorStatus={collectorStatus}
          collectorSyncing={collectorSyncing}
          collectorSyncResult={collectorSyncResult}
          showCollectorToken={showCollectorToken}
          setShowCollectorToken={setShowCollectorToken}
          collapsed={collapsedSections.collector}
          onToggleSection={() => toggleSection('collector')}
          onToggleCollectorEnabled={onToggleCollectorEnabled}
          handleCollectorTest={handleCollectorTest}
          handleCollectorSync={handleCollectorSync}
        />
        <EmailRelayConfigSection
          t={t}
          emailRelayConfig={emailRelayConfig}
          setEmailRelayConfig={setEmailRelayConfig}
          emailRelayTesting={emailRelayTesting}
          emailRelayTestResult={emailRelayTestResult}
          showEmailPassword={showEmailPassword}
          setShowEmailPassword={setShowEmailPassword}
          collapsed={collapsedSections.emailRelay}
          onToggleSection={() => toggleSection('emailRelay')}
          onToggleEmailRelayEnabled={onToggleEmailRelayEnabled}
          handleEmailRelayTest={handleEmailRelayTest}
        />
        <AiConfigSection
          t={t}
          aiConfig={aiConfig}
          setAiConfig={setAiConfig}
          collapsed={collapsedSections.ai}
          onToggleSection={() => toggleSection('ai')}
          getAiProviderValue={getAiProviderValue}
          handleAiProviderChange={handleAiProviderChange}
          customName={customName}
          setCustomName={setCustomName}
          customUrl={customUrl}
          setCustomUrl={setCustomUrl}
          currentAiApiKey={currentAiApiKey}
          setCurrentAiApiKey={setCurrentAiApiKey}
          currentAiModel={currentAiModel}
          setCurrentAiModel={setCurrentAiModel}
          showAiApiKey={showAiApiKey}
          setShowAiApiKey={setShowAiApiKey}
          availableModels={availableModels}
          modelInputMode={modelInputMode}
          setModelInputMode={setModelInputMode}
          handleRefreshModels={handleRefreshModels}
          refreshingModels={refreshingModels}
          refreshModelsResult={refreshModelsResult}
          onToggleAutoTranslateEnabled={onToggleAutoTranslateEnabled}
          onChangeAutoTranslateSourceLang={onChangeAutoTranslateSourceLang}
          onChangeAutoTranslateTargetLang={onChangeAutoTranslateTargetLang}
          handleAiTest={handleAiTest}
          aiTesting={aiTesting}
          aiTestResult={aiTestResult}
        />
      </div>

      <OcrConfigSection
        t={t}
        ocrConfig={ocrConfig}
        setOcrConfig={setOcrConfig}
        collapsed={collapsedSections.ocr}
        onToggleSection={() => toggleSection('ocr')}
        currentOcrApiKey={currentOcrApiKey}
        setCurrentOcrApiKey={setCurrentOcrApiKey}
        currentOcrApiSecret={currentOcrApiSecret}
        setCurrentOcrApiSecret={setCurrentOcrApiSecret}
        currentOcrModel={currentOcrModel}
        setCurrentOcrModel={setCurrentOcrModel}
        showOcrApiKey={showOcrApiKey}
        setShowOcrApiKey={setShowOcrApiKey}
        handleOcrTest={handleOcrTest}
        ocrTesting={ocrTesting}
        ocrTestResult={ocrTestResult}
      />

      <McpConfigSection
        t={t}
        mcpConfig={mcpConfig}
        setMcpConfig={setMcpConfig}
        actualMcpPort={actualMcpPort}
        collapsed={collapsedSections.mcp}
        onToggleSection={() => toggleSection('mcp')}
        getWheelNextNumber={getWheelNextNumber}
        copySuccess={copySuccess}
        setCopySuccess={setCopySuccess}
      />
    </>
  );
}

export default IntegrationsCoreSection;
