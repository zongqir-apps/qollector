import { memo, useState } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CopyPlus,
  FileText,
  Loader2,
  RefreshCw,
  Wand2,
} from 'lucide-react';

function AiResultCanvas({
  t,
  sourceText,
  running,
  errorText,
  resultText,
  activeAction,
  responseMeta,
  copied,
  savingResult,
  replacedSuccess,
  savedNewSuccess,
  canReplaceOriginal,
  resultCardRef,
  onExecuteAction,
  onCopyResult,
  onSaveAsNew,
  onReplaceOriginal,
}) {
  const [showSource, setShowSource] = useState(false);

  const normalizedSummary = sourceText.replace(/\s+/g, ' ').trim();
  const sourceSummaryText = normalizedSummary.length > 48
    ? `${normalizedSummary.slice(0, 48)}...`
    : normalizedSummary;

  return (
    <>
      <div className="ai-workspace-source-collapse">
        <button
          type="button"
          className="ai-workspace-source-toggle"
          onClick={() => setShowSource((prev) => !prev)}
          aria-expanded={showSource}
        >
          <FileText size={12} />
          <span className="ai-workspace-source-summary">{sourceSummaryText}</span>
          <span className="ai-workspace-source-icon">
            {showSource ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </span>
        </button>
        {showSource && (
          <div className="ai-workspace-source-content">
            <pre>{sourceText}</pre>
          </div>
        )}
      </div>

      <div className="ai-workspace-canvas" ref={resultCardRef}>
        {running && (
          <div className="ai-workspace-status running">
            <Loader2 size={20} className="ai-spin" />
            <span className="ai-workspace-status-text">
              {t('aiAssistant.runningAction', { name: activeAction?.name || '' })}
            </span>
          </div>
        )}

        {errorText && !running && (
          <div className="ai-workspace-status error">
            <div className="ai-workspace-error-msg">{errorText}</div>
            {activeAction && (
              <button
                type="button"
                className="ai-workspace-retry-btn"
                onClick={() => onExecuteAction(activeAction)}
              >
                <RefreshCw size={12} />
                <span>{t('common.retry', '重试')}</span>
              </button>
            )}
          </div>
        )}

        {!running && !errorText && !resultText && (
          <div className="ai-workspace-empty">
            <div className="ai-workspace-empty-icon">
              <Bot size={22} />
            </div>
            <div className="ai-workspace-empty-title">{t('aiAssistant.emptyHintTitle')}</div>
            <div className="ai-workspace-empty-sub">{t('aiAssistant.emptyHintSubtitle')}</div>
          </div>
        )}

        {!running && resultText && (
          <div className="ai-workspace-result-body">
            <div className="ai-workspace-result-content">{resultText}</div>
          </div>
        )}
      </div>

      <footer className="ai-workspace-footer">
        <div className="ai-workspace-footer-meta">
          {responseMeta.model && (
            <span className="ai-workspace-meta-model">{responseMeta.model}</span>
          )}
          {resultText && (
            <span className="ai-workspace-meta-chars">
              {t('aiAssistant.chars', { count: resultText.length })}
            </span>
          )}
        </div>

        <div className="ai-workspace-footer-actions">
          <button
            type="button"
            className={`ai-workspace-btn secondary ${copied ? 'success' : ''}`}
            onClick={onCopyResult}
            disabled={!resultText.trim() || running}
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? t('aiAssistant.copied') : t('aiAssistant.copy')}</span>
          </button>

          <button
            type="button"
            className={`ai-workspace-btn secondary ${savedNewSuccess ? 'success' : ''}`}
            onClick={onSaveAsNew}
            disabled={!resultText.trim() || running || savingResult}
            title={t('aiAssistant.saveAsNew')}
          >
            {savedNewSuccess ? <Check size={13} /> : <CopyPlus size={13} />}
            <span>
              {savedNewSuccess ? t('aiAssistant.saveAsNewSuccess') : t('aiAssistant.saveAsNew')}
            </span>
          </button>

          {canReplaceOriginal && (
            <button
              type="button"
              className={`ai-workspace-btn primary ${replacedSuccess ? 'success' : ''}`}
              onClick={onReplaceOriginal}
              disabled={!resultText.trim() || running || savingResult}
              title={t('aiAssistant.replaceOriginal')}
            >
              {replacedSuccess ? <Check size={13} /> : <Wand2 size={13} />}
              <span>
                {replacedSuccess ? t('aiAssistant.replaceSuccess') : t('aiAssistant.replaceOriginal')}
              </span>
            </button>
          )}
        </div>
      </footer>
    </>
  );
}

export default memo(AiResultCanvas);
