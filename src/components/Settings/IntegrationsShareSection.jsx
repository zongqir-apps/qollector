import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ShieldCheck, ExternalLink } from 'lucide-react';
import { DEFAULT_RELAY_URL, validateRelayBaseUrl } from '../../share/providers';
import useIsMounted from '../hooks/useIsMounted';
import CollapsibleSection from './primitives/CollapsibleSection';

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
  const mountedRef = useIsMounted();
  const testControllerRef = useRef(null);

  useEffect(() => () => {
    if (testControllerRef.current) {
      testControllerRef.current.abort();
      testControllerRef.current = null;
    }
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
    const rawTarget = trimmedCustom || DEFAULT_RELAY_URL;
    let timedOut = false;
    const timeoutId = controller
      ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, RELAY_TEST_TIMEOUT_MS)
      : null;
    try {
      const { base: targetUrl } = validateRelayBaseUrl(rawTarget);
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
          message: t('settings.share.testFailedWithReason', { reason: `HTTP ${resp.status}` }),
        });
      }
    } catch (err) {
      if (!mountedRef.current || testControllerRef.current !== controller) return;
      const reason = timedOut
        ? t('settings.share.testTimeout', { seconds: Math.round(RELAY_TEST_TIMEOUT_MS / 1000) })
        : (err?.message || t('settings.share.testNetworkError'));
      setShareTestResult({
        success: false,
        message: t('settings.share.testFailedWithReason', { reason }),
      });
    } finally {
      if (timeoutId != null) clearTimeout(timeoutId);
      const isCurrent = testControllerRef.current === controller;
      if (isCurrent) {
        testControllerRef.current = null;
      }
      if (mountedRef.current && isCurrent) {
        setShareTesting(false);
      }
    }
  };

  return (
    <CollapsibleSection
      title={t('settings.tabs.share')}
      collapsed={collapsed}
      onToggle={onToggle}
      wrapInContent
    >
      <div className="share-info-card">
        <div className="share-info-card-title">
          <ShieldCheck size={16} className="share-info-card-icon" aria-hidden="true" />
          <span>{t('settings.share.e2eeTitle')}</span>
        </div>
        <p className="share-info-card-desc">
          {t('settings.share.e2eeDesc')}
        </p>
      </div>

      <div className="share-url-header">
        <label className="setting-label share-field-label" htmlFor="settings-share-relay-url">
          {t('settings.share.relayUrlLabel')}
        </label>
        <button
          type="button"
          className="share-doc-link"
          onClick={() => {
            void invoke('open_url', { url: 'https://qollect-share.zongqir.com/docs' }).catch(console.error);
          }}
          title={t('settings.share.viewDocTooltip')}
        >
          <ExternalLink size={12} aria-hidden="true" />
          <span>{t('settings.share.viewDoc')}</span>
        </button>
      </div>
      <div className="share-url-row">
        <input
          id="settings-share-relay-url"
          type="text"
          value={shareConfig.relay_url || ''}
          onChange={(e) => handleRelayUrlChange(e.target.value)}
          onBlur={handleRelayUrlBlur}
          placeholder={DEFAULT_RELAY_URL}
          className="setting-input setting-flex-1"
        />
        <button
          type="button"
          className="test-btn share-test-btn"
          onClick={handleTestRelay}
          disabled={shareTesting}
        >
          {shareTesting ? t('settings.testing') : t('settings.share.testConnection')}
        </button>
      </div>
      <small className="setting-hint-block">
        {t('settings.share.relayUrlHint')}
      </small>

      {shareTestResult && (
        <small
          className={`setting-status share-test-status ${shareTestResult.success ? 'success' : 'error'}`}
          role={shareTestResult.success ? 'status' : 'alert'}
        >
          {shareTestResult.message}
        </small>
      )}
    </CollapsibleSection>
  );
}

export default IntegrationsShareSection;
