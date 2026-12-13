import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronDown, ChevronRight } from 'lucide-react';

function McpConfigSection({
  t,
  mcpConfig,
  setMcpConfig,
  actualMcpPort,
  collapsed,
  onToggleSection,
  getWheelNextNumber,
  copySuccess,
  setCopySuccess,
}) {
  const [portDraftOverride, setPortDraftOverride] = useState(null);
  const mcpPortDraft = portDraftOverride ?? String(mcpConfig.port || 38470);
  const copyTimerRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const triggerCopyFeedback = () => {
    if (!mountedRef.current) return;
    setCopySuccess(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setCopySuccess(false);
      copyTimerRef.current = null;
    }, 2000);
  };

  if (!mcpConfig.enabled) return null;

  return (
    <div className="settings-content">
      <div className="setting-group-title section-title collapsible-title" onClick={onToggleSection}>
        {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
        {t('settings.tabs.mcp')}
      </div>
      {!collapsed && (
        <>
          <div className="setting-item">
            <label>{t('settings.mcp.port')}</label>
            <input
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
                    await invoke('copy_plain_text', { text: config });
                    triggerCopyFeedback();
                  } catch (err) {
                    console.error('Failed to copy MCP config:', err);
                    try {
                      await navigator.clipboard?.writeText(config);
                      triggerCopyFeedback();
                    } catch {
                      // ignore fallback failure
                    }
                  }
                }}
                className={`test-btn${copySuccess ? ' copy-done' : ''}`}
              >
                {copySuccess ? `[OK] ${t('settings.mcp.configCopied')}` : t('settings.mcp.copyConfig')}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default McpConfigSection;
