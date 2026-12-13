import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronDown, ChevronRight, ShieldCheck, ExternalLink } from 'lucide-react';
import { DEFAULT_RELAY_URL } from '../../share/providers';

const RELAY_TEST_TIMEOUT_MS = 10_000;

function IntegrationsShareSection({
  t,
  shareConfig,
  setShareConfig,
  shareTesting,
  setShareTesting,
  shareTestResult,
  setShareTestResult,
  collapsed,
  onToggle,
}) {
  const mountedRef = useRef(true);
  const testControllerRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (testControllerRef.current) {
        testControllerRef.current.abort();
        testControllerRef.current = null;
      }
    };
  }, []);

  const handleRelayUrlChange = (value) => {
    setShareConfig({
      ...shareConfig,
      relay_url: value,
    });
  };

  const handleRelayUrlBlur = () => {
    const trimmed = String(shareConfig.relay_url || '').trim();
    if (trimmed !== shareConfig.relay_url) {
      setShareConfig({
        ...shareConfig,
        relay_url: trimmed,
      });
    }
  };

  const handleTestRelay = async () => {
    if (testControllerRef.current) {
      testControllerRef.current.abort();
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    testControllerRef.current = controller;
    setShareTesting(true);
    setShareTestResult(null);
    const trimmedCustom = String(shareConfig.relay_url || '').trim();
    const targetUrl = (trimmedCustom || DEFAULT_RELAY_URL).replace(/\/+$/, '');
    let timedOut = false;
    const timeoutId = controller
      ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, RELAY_TEST_TIMEOUT_MS)
      : null;
    try {
      const parsed = new URL(targetUrl);
      if (parsed.protocol !== 'https:') {
        throw new Error('Relay URL must use https://');
      }
      const resp = await fetch(`${targetUrl}/healthz`, {
        method: 'GET',
        mode: 'cors',
        signal: controller?.signal,
      });
      if (!mountedRef.current || testControllerRef.current !== controller) return;
      if (resp.ok) {
        setShareTestResult({
          success: true,
          message: t('settings.share.testSuccess'),
        });
      } else {
        setShareTestResult({
          success: false,
          message: `${t('settings.share.testFailed')}: HTTP ${resp.status}`,
        });
      }
    } catch (err) {
      if (!mountedRef.current || testControllerRef.current !== controller) return;
      const reason = timedOut
        ? `Timeout (${Math.round(RELAY_TEST_TIMEOUT_MS / 1000)}s)`
        : (err?.message || 'Network error');
      setShareTestResult({
        success: false,
        message: `${t('settings.share.testFailed')}: ${reason}`,
      });
    } finally {
      if (timeoutId != null) clearTimeout(timeoutId);
      if (testControllerRef.current === controller) {
        testControllerRef.current = null;
      }
      if (mountedRef.current) {
        setShareTesting(false);
      }
    }
  };

  return (
    <div className="settings-content">
      <div className="setting-group-title section-title collapsible-title" onClick={onToggle}>
        {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
        {t('settings.tabs.share')}
      </div>
      {!collapsed && (
        <>
          <div className="share-info-card" style={{
            background: 'var(--panel-item-bg, rgba(255, 255, 255, 0.03))',
            border: '1px solid var(--border-light)',
            borderRadius: '10px',
            padding: '12px 14px',
            marginBottom: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--text-primary)', fontWeight: 500, fontSize: '13px' }}>
              <ShieldCheck size={16} style={{ color: 'var(--state-success-fg)' }} />
              <span>{t('settings.share.e2eeTitle')}</span>
            </div>
            <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              {t('settings.share.e2eeDesc')}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
            <label className="setting-label share-field-label" style={{ margin: 0 }}>
              {t('settings.share.relayUrlLabel')}
            </label>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                invoke('open_url', { url: 'https://qollect-share.zongqir.com/docs' }).catch(console.error);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '12px',
                color: 'var(--accent-color)',
                textDecoration: 'none',
                cursor: 'pointer',
              }}
              title={t('settings.share.viewDocTooltip')}
            >
              <ExternalLink size={12} />
              <span>{t('settings.share.viewDoc')}</span>
            </a>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <input
              type="text"
              value={shareConfig.relay_url || ''}
              onChange={(e) => handleRelayUrlChange(e.target.value)}
              onBlur={handleRelayUrlBlur}
              placeholder={DEFAULT_RELAY_URL}
              className="setting-input"
              style={{ flex: 1 }}
            />
            <button
              className="test-btn"
              onClick={handleTestRelay}
              disabled={shareTesting}
              style={{ whiteSpace: 'nowrap' }}
            >
              {shareTesting ? t('settings.testing') : t('settings.share.testConnection')}
            </button>
          </div>
          <small className="setting-hint-block">
            {t('settings.share.relayUrlHint')}
          </small>

          {shareTestResult && (
            <small className={`setting-status ${shareTestResult.success ? 'success' : 'error'}`} style={{ display: 'block', marginTop: '6px' }}>
              {shareTestResult.message}
            </small>
          )}
        </>
      )}
    </div>
  );
}

export default IntegrationsShareSection;
