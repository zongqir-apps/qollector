import { memo } from 'react';
import { ArrowLeft, Bot, Code2, FileText, X } from 'lucide-react';

function AiWorkspaceHeader({
  t,
  scenarioMode,
  sourceType,
  sourceLength,
  onClose,
}) {
  return (
    <header className="ai-workspace-header">
      <div className="ai-workspace-header-left">
        <button
          type="button"
          className="ai-workspace-back-btn"
          onClick={onClose}
          title={t('aiAssistant.back')}
        >
          <ArrowLeft size={15} />
          <span className="ai-workspace-back-label">{t('aiAssistant.back')}</span>
        </button>
        <div className="ai-workspace-title-area">
          <Bot size={14} className="ai-workspace-title-icon" />
          <span className="ai-workspace-title-text">{t('aiAssistant.title')}</span>
        </div>

        <div
          className={`ai-workspace-scenario-badge ${scenarioMode === 'code_log' ? 'code-mode' : ''}`}
          title={
            scenarioMode === 'code_log'
              ? t('aiAssistant.scenarioBadgeCodeTooltip', '情境感知：已适配代码与日志诊断预设')
              : t('aiAssistant.scenarioBadgeTextTooltip', '情境感知：已适配通用文本预设')
          }
        >
          {scenarioMode === 'code_log' ? <Code2 size={11} /> : <FileText size={11} />}
          <span>
            {scenarioMode === 'code_log'
              ? t('aiAssistant.scenario.codeLog')
              : t('aiAssistant.scenario.generalText')}
          </span>
        </div>

        <span className="ai-workspace-meta-tag">
          {t(`aiAssistant.sourceType.${sourceType}`, { defaultValue: sourceType })} ·{' '}
          {t('aiAssistant.chars', { count: sourceLength })}
        </span>
      </div>

      <div className="ai-workspace-header-right">
        <button
          type="button"
          className="ai-workspace-close-btn"
          onClick={onClose}
          title={t('aiAssistant.close')}
          aria-label={t('aiAssistant.close')}
        >
          <X size={15} />
        </button>
      </div>
    </header>
  );
}

export default memo(AiWorkspaceHeader);
