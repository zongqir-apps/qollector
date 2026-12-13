import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Check } from 'lucide-react';
import useIsMounted from '../../hooks/useIsMounted';
import CollapsibleSection from '../primitives/CollapsibleSection';

function McpConfigSection({
  t,
  mcpConfig,
  setMcpConfig,
  actualMcpPort,
  mcpError = '',
  collapsed,
  onToggleSection,
  getWheelNextNumber,
  copySuccess,
  setCopySuccess,
}) {
  const [portDraftOverride, setPortDraftOverride] = useState(null);
  const [copyError, setCopyError] = useState('');
  const mcpPortDraft = portDraftOverride ?? String(mcpConfig.port || 38470);
  const copyTimerRef = useRef(null);
  const mountedRef = useIsMounted();

  useEffect(() => () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const triggerCopyFeedback = () => {
    if (!mountedRef.current) return;
    setCopyError('');
    setCopySuccess(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setCopySuccess(false);
      copyTimerRef.current = null;
    }, 2000);
  };

  if (!mcpConfig.enabled) return null;

  return (
    <CollapsibleSection
      title={t('settings.tabs.mcp')}
      collapsed={collapsed}
      onToggle={onToggleSection}
      wrapInContent
    >
      <div className="setting-item">
        <label htmlFor="settings-mcp-port">{t('settings.mcp.port')}</label>
        <input
          id="settings-mcp-port"
          type="number"
          value={mcpPortDraft}
          onChange={(e) => {
            const raw = e.target.value;
            setPortDraftOverride(raw);
            const parsed = parseInt(raw, 10);
            if (Number.isInteger(parsed) && parsed >= 1024 && parsed <= 65535) {
              setMcpConfig({ ...mcpConfig, port: parsed });
            }
          }}
          onBlur={() => {
            const parsed = parseInt(mcpPortDraft, 10);
            const clamped = Number.isInteger(parsed)
              ? Math.min(65535, Math.max(1024, parsed))
              : (mcpConfig.port || 38470);
            setPortDraftOverride(null);
            if (clamped !== mcpConfig.port) {
              setMcpConfig({ ...mcpConfig, port: clamped });
            }
          }}
          onWheel={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const currentValue = mcpConfig.port || 38470;
            const value = getWheelNextNumber({
              rawValue: e.currentTarget.value,
              fallback: currentValue,
              min: 1024,
              max: 65535,
              deltaY: e.deltaY,
            });
            if (value === currentValue) return;
            setPortDraftOverride(null);
            setMcpConfig({ ...mcpConfig, port: value });
          }}
          placeholder="38470"
          className="setting-input"
          min="1024"
          max="65535"
        />
        <small className="setting-hint">
          {t('settings.mcp.portHint')}
          {actualMcpPort !== mcpConfig.port && (
            <span className="setting-warning-inline">
              {t('settings.mcp.actualPort', { port: actualMcpPort })}
            </span>
          )}
        </small>
        {mcpError && (
          <small className="setting-status error" role="alert">
            {mcpError}
          </small>
        )}
      </div>

      <div className="setting-item">
        <div className="info-box">
          <strong>{t('settings.mcp.info.title')}</strong>
          <ul>
            <li>{t('settings.mcp.info.search')}</li>
            <li>{t('settings.mcp.info.recent')}</li>
            <li>{t('settings.mcp.info.get')}</li>
            <li>{t('settings.mcp.info.add')}</li>
            <li>{t('settings.mcp.info.delete')}</li>
            <li>{t('settings.mcp.info.stats')}</li>
          </ul>
        </div>
      </div>

      <div className="setting-item">
        <div className="info-box">
          <strong>{t('settings.mcp.usage.title')}</strong>
          <p>{t('settings.mcp.usage.description')}</p>
          <pre className="settings-code-block">
{`{
  "mcpServers": {
    "qollect": {
      "url": "http://127.0.0.1:${actualMcpPort}/mcp",
      "headers": {
        "Authorization": "Bearer ${mcpConfig.auth_token || ''}"
      }
    }
  }
}`}
          </pre>
          <button
            type="button"
            onClick={async () => {
              const config = JSON.stringify({
                mcpServers: {
                  qollect: {
                    url: `http://127.0.0.1:${actualMcpPort}/mcp`,
                    headers: {
                      Authorization: `Bearer ${mcpConfig.auth_token || ''}`,
                    },
                  },
                },
              }, null, 2);
              try {
                // Only use Tauri copy_plain_text (marked as Qollect self-copy so the Bearer token is never ingested into clipboard history).
                await invoke('copy_plain_text', { text: config });
                triggerCopyFeedback();
              } catch (err) {
                console.error('Failed to copy MCP config:', err);
                if (mountedRef.current) {
                  setCopyError(t('diagnostics.copyFailed', { error: String(err) }));
                }
              }
            }}
            className={`test-btn${copySuccess ? ' copy-done' : ''}`}
          >
            {copySuccess ? (
              <>
                <Check size={14} aria-hidden="true" />
                <span>{t('settings.mcp.configCopied')}</span>
              </>
            ) : t('settings.mcp.copyConfig')}
          </button>
          {copyError && (
            <small className="setting-status error" role="alert">
              {copyError}
            </small>
          )}
        </div>
      </div>
    </CollapsibleSection>
  );
}

export default McpConfigSection;
