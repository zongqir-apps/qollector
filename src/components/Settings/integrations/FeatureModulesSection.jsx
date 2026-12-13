import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { detectClientPlatform } from '../../../store/modules/platformSupport';
import useIsMounted from '../../hooks/useIsMounted';
import useWindowHiddenProbe from '../hooks/useWindowHiddenProbe';
import SettingToggleRow from '../primitives/SettingToggleRow';

function supportsInputCapture() {
  return detectClientPlatform() === 'windows';
}

function FeatureModulesSection({
  t,
  generalConfig,
  generalConfigLoaded = true,
  patchGeneralConfig,
  aiConfig,
  mcpConfig,
  mcpError = '',
  onToggleAiEnabled,
  onToggleMcpEnabled,
}) {
  const mountedRef = useIsMounted();
  const { activeProbeId, runHiddenProbe } = useWindowHiddenProbe();
  const [inputProbeResult, setInputProbeResult] = useState(null);
  const [chatProbeResult, setChatProbeResult] = useState(null);
  const inputCaptureSupported = supportsInputCapture();

  const inputProbePending = activeProbeId === 'input';
  const chatProbePending = activeProbeId === 'chat';
  const anyProbeRunning = activeProbeId !== null;

  const runChatContextProbe = async () => {
    setChatProbeResult(null);
    const outcome = await runHiddenProbe('chat', () => (
      invoke('probe_and_send_chat_context', { delayMs: 2500 })
    ));
    if (outcome.skipped || !mountedRef.current) return;
    if (outcome.ok) {
      const result = outcome.result;
      setChatProbeResult({
        type: result.uploaded ? 'success' : (result.captured ? 'warning' : 'error'),
        result,
      });
    } else {
      console.error('Chat context probe failed:', outcome.error);
      setChatProbeResult({ type: 'error', error: String(outcome.error) });
    }
  };

  const runInputAccessProbe = async () => {
    setInputProbeResult(null);
    const outcome = await runHiddenProbe('input', () => (
      invoke('probe_focused_text', { delayMs: 6000 })
    ));
    if (outcome.skipped || !mountedRef.current) return;
    if (outcome.ok) {
      const result = outcome.result;
      setInputProbeResult({ type: result.readable ? 'success' : 'neutral', result });
    } else {
      console.error('Focused text probe failed:', outcome.error);
      setInputProbeResult({ type: 'error', error: String(outcome.error) });
    }
  };

  return (
    <>
      <div className="setting-group-title section-title">{t('settings.general.featureModules')}</div>
      <div className="setting-group">
        <SettingToggleRow
          label={t('settings.general.enableAI')}
          description={t('settings.general.enableAIHint')}
          checked={aiConfig.enabled}
          onChange={(checked) => onToggleAiEnabled(checked)}
        />
        <SettingToggleRow
          label={t('settings.general.enableMCP')}
          badge={t('settings.general.betaBadge')}
          description={t('settings.general.enableMCPHint')}
          checked={mcpConfig.enabled}
          onChange={(checked) => onToggleMcpEnabled(checked)}
        />
        {mcpError && (
          <small className="setting-status error setting-inline-feedback" role="alert">
            {mcpError}
          </small>
        )}
        {inputCaptureSupported && (
          <>
            <SettingToggleRow
              label={t('settings.general.inputCapture')}
              description={t('settings.general.inputCaptureHint')}
              checked={generalConfig.input_capture_enabled || false}
              disabled={!generalConfigLoaded}
              onChange={(checked) => {
                void patchGeneralConfig({ input_capture_enabled: checked });
              }}
            />
            <div className="input-capture-tools">
              <small className="setting-hint">{t('settings.general.inputAccessProbeHint')}</small>
              <div className="setting-action-row">
                <button
                  type="button"
                  className="test-btn"
                  disabled={anyProbeRunning}
                  onClick={runInputAccessProbe}
                >
                  {inputProbePending
                    ? t('settings.general.inputAccessProbeRunning')
                    : t('settings.general.inputAccessProbeAction')}
                </button>
              </div>
              {inputProbeResult?.result && (
                <div
                  className={`input-access-probe-result ${inputProbeResult.type}`}
                  role="status"
                >
                  <strong>
                    {inputProbeResult.result.readable
                      ? t('settings.general.inputAccessProbeReadable')
                      : inputProbeResult.result.is_password
                        ? t('settings.general.inputAccessProbePassword')
                        : t('settings.general.inputAccessProbeUnreadable')}
                  </strong>
                  <span>
                    {t('settings.general.inputAccessProbeControl', {
                      control: inputProbeResult.result.control_type || '-',
                      framework: inputProbeResult.result.framework_id || '-',
                    })}
                  </span>
                  {inputProbeResult.result.readable && (
                    <pre>{inputProbeResult.result.text_preview || t('settings.general.inputAccessProbeEmpty')}</pre>
                  )}
                  {!inputProbeResult.result.readable && inputProbeResult.result.read_error && (
                    <span>{inputProbeResult.result.read_error}</span>
                  )}
                </div>
              )}
              {inputProbeResult?.error && (
                <small className="setting-status setting-status-emphasis error" role="alert">
                  {t('settings.general.inputAccessProbeFailed', { error: inputProbeResult.error })}
                </small>
              )}
            </div>
            <SettingToggleRow
              label={t('settings.general.chatContextCapture')}
              description={t('settings.general.chatContextCaptureHint')}
              checked={generalConfig.chat_context_capture_enabled || false}
              disabled={!generalConfigLoaded}
              onChange={(checked) => {
                void patchGeneralConfig({ chat_context_capture_enabled: checked });
              }}
            />
            {generalConfig.chat_context_capture_enabled && (
              <div className="setting-item chat-context-mode-panel">
                <div className="info-box chat-context-mode-hint">
                  {t('settings.general.chatContextCaptureModeHint')}
                </div>
                <div className="chat-context-mode-list">
                  <label className="chat-context-mode-option">
                    <input
                      type="radio"
                      name="chatContextCaptureMode"
                      value="local_ocr"
                      checked={(generalConfig.chat_context_capture_mode || 'local_ocr') === 'local_ocr'}
                      onChange={() => {
                        void patchGeneralConfig({ chat_context_capture_mode: 'local_ocr' });
                      }}
                    />
                    <div>
                      <div className="chat-context-mode-title">
                        {t('settings.general.chatContextCaptureModeLocalOcr')}
                      </div>
                      <div className="chat-context-mode-desc">
                        {t('settings.general.chatContextCaptureModeLocalOcrDesc')}
                      </div>
                    </div>
                  </label>

                  <label className="chat-context-mode-option">
                    <input
                      type="radio"
                      name="chatContextCaptureMode"
                      value="cloud_llm"
                      checked={generalConfig.chat_context_capture_mode === 'cloud_llm'}
                      onChange={() => {
                        void patchGeneralConfig({ chat_context_capture_mode: 'cloud_llm' });
                      }}
                    />
                    <div>
                      <div className="chat-context-mode-title">
                        {t('settings.general.chatContextCaptureModeCloudLlm')}
                      </div>
                      <div className="chat-context-mode-desc">
                        {t('settings.general.chatContextCaptureModeCloudLlmDesc')}
                      </div>
                    </div>
                  </label>
                </div>

                <div className="chat-context-probe-tools">
                  <small className="setting-hint">{t('settings.general.chatContextProbeHint')}</small>
                  <div className="setting-action-row chat-context-probe-actions">
                    <button
                      type="button"
                      className="test-btn"
                      disabled={anyProbeRunning}
                      onClick={runChatContextProbe}
                    >
                      {chatProbePending
                        ? t('settings.general.chatContextProbeRunning')
                        : t('settings.general.chatContextProbeAction')}
                    </button>
                  </div>

                  {chatProbeResult?.result && (
                    <div
                      className={`chat-context-probe-result ${chatProbeResult.type}`}
                      role="status"
                    >
                      <div className="chat-context-probe-head">
                        <strong>
                          {chatProbeResult.result.source_app || t('item.unknown')} · {chatProbeResult.result.window_title || t('common.untitled')}
                        </strong>
                        <span
                          className={`chat-context-probe-badge ${chatProbeResult.result.is_chat_target ? 'is-hit' : 'is-miss'}`}
                        >
                          {chatProbeResult.result.is_chat_target
                            ? t('settings.general.chatContextProbeTargetHit')
                            : t('settings.general.chatContextProbeTargetMiss')}
                        </span>
                      </div>

                      {chatProbeResult.result.captured && (
                        <div className="chat-context-probe-meta">
                          {t('settings.general.chatContextProbeCaptured', {
                            width: chatProbeResult.result.window_width,
                            height: chatProbeResult.result.window_height,
                            size: Math.round(chatProbeResult.result.image_size_bytes / 1024),
                          })}
                        </div>
                      )}

                      {chatProbeResult.result.image_preview_base64 && (
                        <div className="chat-context-probe-preview-wrap">
                          <div className="chat-context-probe-preview-label">
                            {t('settings.general.chatContextProbePreview')}
                          </div>
                          <img
                            src={`data:image/jpeg;base64,${chatProbeResult.result.image_preview_base64}`}
                            alt={t('settings.general.chatContextProbePreviewAlt', { defaultValue: 'Captured Preview' })}
                            className="chat-context-probe-preview-img"
                          />
                        </div>
                      )}

                      {chatProbeResult.result.uploaded ? (
                        <div className="chat-context-probe-upload-ok">
                          {t('settings.general.chatContextProbeUploadSuccess')}
                          {chatProbeResult.result.engine === 'local_ocr' && ` ${t('settings.general.chatContextProbeLocalOcrCount', { count: chatProbeResult.result.message_count })}`}
                        </div>
                      ) : (
                        chatProbeResult.result.error && (
                          <div className="chat-context-probe-upload-err">
                            {t('settings.general.chatContextProbeUploadFailed', { error: chatProbeResult.result.error })}
                          </div>
                        )
                      )}
                    </div>
                  )}

                  {chatProbeResult?.error && (
                    <small className="setting-status setting-status-emphasis error chat-context-probe-error" role="alert">
                      {t('settings.general.chatContextProbeUploadFailed', { error: chatProbeResult.error })}
                    </small>
                  )}
                </div>
              </div>
            )}
          </>
        )}
        <SettingToggleRow
          label={t('settings.general.textChunkSplitter')}
          description={t('settings.general.textChunkSplitterHint')}
          checked={generalConfig.text_chunk_splitter_enabled || false}
          disabled={!generalConfigLoaded}
          onChange={(checked) => {
            void patchGeneralConfig({ text_chunk_splitter_enabled: checked });
          }}
        />
      </div>
    </>
  );
}

export default FeatureModulesSection;
