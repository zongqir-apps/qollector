import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import useAppStore from '../../../store/useAppStore';
import { detectClientPlatform } from '../../../store/modules/platformSupport';

function supportsInputCapture() {
  return detectClientPlatform() === 'windows';
}

function FeatureModulesSection({
  t,
  generalConfig,
  setGeneralConfig,
  aiConfig,
  mcpConfig,
  onToggleAiEnabled,
  onToggleMcpEnabled,
}) {
  const [inputProbePending, setInputProbePending] = useState(false);
  const [inputProbeResult, setInputProbeResult] = useState(null);
  const [chatProbePending, setChatProbePending] = useState(false);
  const [chatProbeResult, setChatProbeResult] = useState(null);
  const inputCaptureSupported = supportsInputCapture();

  const runChatContextProbe = async () => {
    setChatProbePending(true);
    setChatProbeResult(null);
    const appWindow = getCurrentWindow();
    const probe = invoke('probe_and_send_chat_context', { delayMs: 2500 });

    try {
      await appWindow.hide();
      const result = await probe;
      setChatProbeResult({
        type: result.uploaded ? 'success' : (result.captured ? 'warning' : 'error'),
        result,
      });
    } catch (error) {
      console.error('Chat context probe failed:', error);
      setChatProbeResult({ type: 'error', error: String(error) });
    } finally {
      await appWindow.show().catch(() => {});
      await appWindow.setFocus().catch(() => {});
      setChatProbePending(false);
    }
  };

  const runInputAccessProbe = async () => {
    setInputProbePending(true);
    setInputProbeResult(null);
    const appWindow = getCurrentWindow();
    const probe = invoke('probe_focused_text', { delayMs: 6000 });

    try {
      await appWindow.hide();
      const result = await probe;
      setInputProbeResult({ type: result.readable ? 'success' : 'neutral', result });
    } catch (error) {
      console.error('Focused text probe failed:', error);
      setInputProbeResult({ type: 'error', error: String(error) });
    } finally {
      await appWindow.show().catch(() => {});
      await appWindow.setFocus().catch(() => {});
      setInputProbePending(false);
    }
  };

  return (
    <>
      <div className="setting-group-title section-title">{t('settings.general.featureModules')}</div>
      <div className="setting-group">
        <label className="sg-row setting-toggle-row">
          <span className="toggle-label-group">
            <span className="toggle-label">{t('settings.general.enableAI')}</span>
            <span className="toggle-desc">{t('settings.general.enableAIHint')}</span>
          </span>
          <span className="toggle-switch">
            <input
              type="checkbox"
              checked={aiConfig.enabled}
              onChange={(e) => onToggleAiEnabled(e.target.checked)}
            />
            <span className="toggle-slider" />
          </span>
        </label>
        <label className="sg-row setting-toggle-row">
          <span className="toggle-label-group">
            <span className="toggle-title-inline">
              <span className="toggle-label">{t('settings.general.enableMCP')}</span>
              <span className="beta-badge">{t('settings.general.betaBadge')}</span>
            </span>
            <span className="toggle-desc">{t('settings.general.enableMCPHint')}</span>
          </span>
          <span className="toggle-switch">
            <input
              type="checkbox"
              checked={mcpConfig.enabled}
              onChange={(e) => onToggleMcpEnabled(e.target.checked)}
            />
            <span className="toggle-slider" />
          </span>
        </label>
        {inputCaptureSupported && (
          <>
            <label className="sg-row setting-toggle-row">
              <span className="toggle-label-group">
                <span className="toggle-label">{t('settings.general.inputCapture')}</span>
                <span className="toggle-desc">{t('settings.general.inputCaptureHint')}</span>
              </span>
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  checked={generalConfig.input_capture_enabled || false}
                  onChange={async (event) => {
                    const updated = {
                      ...generalConfig,
                      input_capture_enabled: event.target.checked,
                    };
                    setGeneralConfig(updated);
                    try {
                      await invoke('update_general_config', { config: updated });
                    } catch (error) {
                      console.error('Failed to save input capture config:', error);
                      setGeneralConfig(generalConfig);
                    }
                  }}
                />
                <span className="toggle-slider" />
              </span>
            </label>
            <div className="input-capture-tools">
              <small className="setting-hint">{t('settings.general.inputAccessProbeHint')}</small>
              <div className="setting-action-row">
                <button
                  type="button"
                  className="test-btn"
                  disabled={inputProbePending}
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
            <label className="sg-row setting-toggle-row">
              <span className="toggle-label-group">
                <span className="toggle-label">{t('settings.general.chatContextCapture')}</span>
                <span className="toggle-desc">{t('settings.general.chatContextCaptureHint')}</span>
              </span>
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  checked={generalConfig.chat_context_capture_enabled || false}
                  onChange={async (event) => {
                    const updated = {
                      ...generalConfig,
                      chat_context_capture_enabled: event.target.checked,
                    };
                    setGeneralConfig(updated);
                    try {
                      await invoke('update_general_config', { config: updated });
                    } catch (error) {
                      console.error('Failed to save chat context capture config:', error);
                      setGeneralConfig(generalConfig);
                    }
                  }}
                />
                <span className="toggle-slider" />
              </span>
            </label>
            {generalConfig.chat_context_capture_enabled && (
              <div className="setting-item" style={{ paddingLeft: '1rem', marginTop: '0.25rem' }}>
                <div className="info-box" style={{ marginBottom: '0.75rem' }}>
                  {t('settings.general.chatContextCaptureModeHint')}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="chatContextCaptureMode"
                      value="local_ocr"
                      checked={(generalConfig.chat_context_capture_mode || 'local_ocr') === 'local_ocr'}
                      onChange={async () => {
                        const updated = {
                          ...generalConfig,
                          chat_context_capture_mode: 'local_ocr',
                        };
                        setGeneralConfig(updated);
                        try {
                          await invoke('update_general_config', { config: updated });
                        } catch (error) {
                          console.error('Failed to save chat context mode:', error);
                          setGeneralConfig(generalConfig);
                        }
                      }}
                      style={{ marginTop: '0.2rem', cursor: 'pointer' }}
                    />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                        {t('settings.general.chatContextCaptureModeLocalOcr')}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.2rem', lineHeight: 1.4 }}>
                        {t('settings.general.chatContextCaptureModeLocalOcrDesc')}
                      </div>
                    </div>
                  </label>

                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="chatContextCaptureMode"
                      value="cloud_llm"
                      checked={generalConfig.chat_context_capture_mode === 'cloud_llm'}
                      onChange={async () => {
                        const updated = {
                          ...generalConfig,
                          chat_context_capture_mode: 'cloud_llm',
                        };
                        setGeneralConfig(updated);
                        try {
                          await invoke('update_general_config', { config: updated });
                        } catch (error) {
                          console.error('Failed to save chat context mode:', error);
                          setGeneralConfig(generalConfig);
                        }
                      }}
                      style={{ marginTop: '0.2rem', cursor: 'pointer' }}
                    />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                        {t('settings.general.chatContextCaptureModeCloudLlm')}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.2rem', lineHeight: 1.4 }}>
                        {t('settings.general.chatContextCaptureModeCloudLlmDesc')}
                      </div>
                    </div>
                  </label>
                </div>

                <div className="chat-context-probe-tools" style={{ marginTop: '1rem', borderTop: '1px solid var(--border-light)', paddingTop: '0.75rem' }}>
                  <small className="setting-hint">{t('settings.general.chatContextProbeHint')}</small>
                  <div className="setting-action-row" style={{ marginTop: '0.5rem', marginBottom: '0.5rem' }}>
                    <button
                      type="button"
                      className="test-btn"
                      disabled={chatProbePending}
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
                      style={{ marginTop: '0.75rem' }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong>
                          {chatProbeResult.result.source_app || t('item.unknown')} · {chatProbeResult.result.window_title || t('common.untitled')}
                        </strong>
                        <span
                          className={`badge ${chatProbeResult.result.is_chat_target ? 'badge-success' : 'badge-warning'}`}
                          style={{
                            fontSize: '11px',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            background: chatProbeResult.result.is_chat_target
                              ? 'var(--state-success-bg)'
                              : 'var(--state-warning-bg)',
                            color: chatProbeResult.result.is_chat_target
                              ? 'var(--state-success-fg)'
                              : 'var(--state-warning-fg)',
                          }}
                        >
                          {chatProbeResult.result.is_chat_target
                            ? t('settings.general.chatContextProbeTargetHit')
                            : t('settings.general.chatContextProbeTargetMiss')}
                        </span>
                      </div>

                      {chatProbeResult.result.captured && (
                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                          {t('settings.general.chatContextProbeCaptured', {
                            width: chatProbeResult.result.window_width,
                            height: chatProbeResult.result.window_height,
                            size: Math.round(chatProbeResult.result.image_size_bytes / 1024),
                          })}
                        </div>
                      )}

                      {chatProbeResult.result.image_preview_base64 && (
                        <div style={{ marginTop: '0.5rem' }}>
                          <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                            {t('settings.general.chatContextProbePreview')}
                          </div>
                          <img
                            src={`data:image/jpeg;base64,${chatProbeResult.result.image_preview_base64}`}
                            alt="Captured Preview"
                            style={{
                              maxWidth: '100%',
                              maxHeight: '180px',
                              objectFit: 'contain',
                              borderRadius: '4px',
                              border: '1px solid var(--border-light)',
                              background: 'var(--bg-secondary)',
                            }}
                          />
                        </div>
                      )}

                      {chatProbeResult.result.uploaded ? (
                        <div style={{ color: 'var(--state-success-fg)', fontWeight: 500, marginTop: '0.25rem' }}>
                          ✅ {t('settings.general.chatContextProbeUploadSuccess')}
                          {chatProbeResult.result.engine === 'local_ocr' && ` ${t('settings.general.chatContextProbeLocalOcrCount', { count: chatProbeResult.result.message_count })}`}
                        </div>
                      ) : (
                        chatProbeResult.result.error && (
                          <div style={{ color: 'var(--state-error-fg)', marginTop: '0.25rem' }}>
                            ❌ {t('settings.general.chatContextProbeUploadFailed', { error: chatProbeResult.result.error })}
                          </div>
                        )
                      )}
                    </div>
                  )}

                  {chatProbeResult?.error && (
                    <small className="setting-status setting-status-emphasis error" role="alert" style={{ marginTop: '0.5rem', display: 'block' }}>
                      {t('settings.general.chatContextProbeUploadFailed', { error: chatProbeResult.error })}
                    </small>
                  )}
                </div>
              </div>
            )}
          </>
        )}
        <label className="sg-row setting-toggle-row">
          <span className="toggle-label-group">
            <span className="toggle-label">{t('settings.general.textChunkSplitter')}</span>
            <span className="toggle-desc">{t('settings.general.textChunkSplitterHint')}</span>
          </span>
          <span className="toggle-switch">
            <input
              type="checkbox"
              checked={generalConfig.text_chunk_splitter_enabled || false}
              onChange={async (event) => {
                const checked = event.target.checked;
                const updated = {
                  ...generalConfig,
                  text_chunk_splitter_enabled: checked,
                };
                setGeneralConfig(updated);
                useAppStore.getState().patchGeneralSettings({ textChunkSplitterEnabled: checked });
                try {
                  await invoke('update_general_config', { config: updated });
                } catch (error) {
                  console.error('Failed to save text chunk splitter config:', error);
                  setGeneralConfig(generalConfig);
                }
              }}
            />
            <span className="toggle-slider" />
          </span>
        </label>
      </div>
    </>
  );
}

export default FeatureModulesSection;
