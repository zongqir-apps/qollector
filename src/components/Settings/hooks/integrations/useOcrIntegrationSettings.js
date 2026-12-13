import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

const SUPPORTED_OCR_PROVIDERS = new Set(['Native', 'Local', 'SiliconFlow', 'DeepSeek']);
const normalizeOcrProvider = (provider) => (
  SUPPORTED_OCR_PROVIDERS.has(provider) ? provider : 'Native'
);

const DEFAULT_OCR_CONFIG = {
  enabled: true,
  current_provider: 'Native',
  credentials: {},
  language: 'chi_sim+eng',
  auto_ocr: true,
};

function useOcrIntegrationSettings({ t, mountedRef, markDirty }) {
  const [ocrConfig, setOcrConfigState] = useState(DEFAULT_OCR_CONFIG);
  const ocrConfigRef = useRef(DEFAULT_OCR_CONFIG);
  const [showOcrApiKey, setShowOcrApiKey] = useState(false);
  const [ocrTesting, setOcrTesting] = useState(false);
  const [ocrTestResult, setOcrTestResult] = useState(null);
  const ocrTestSeqRef = useRef(0);

  useEffect(() => () => {
    ocrTestSeqRef.current += 1;
  }, []);

  const commitOcrConfig = useCallback((nextOrUpdater, { dirty = false } = {}) => {
    const prev = ocrConfigRef.current;
    const rawNext = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
    const next = {
      ...rawNext,
      current_provider: normalizeOcrProvider(rawNext?.current_provider),
    };
    ocrConfigRef.current = next;
    if (mountedRef.current) {
      setOcrConfigState(next);
    }
    if (dirty) {
      markDirty?.();
    }
    return next;
  }, [markDirty, mountedRef]);

  const setOcrConfig = useCallback((nextOrUpdater) => {
    commitOcrConfig(nextOrUpdater, { dirty: true });
  }, [commitOcrConfig]);

  const hydrateOcrConfig = useCallback((loadedOcr) => {
    if (!loadedOcr) return;
    commitOcrConfig(loadedOcr, { dirty: false });
  }, [commitOcrConfig]);

  const activeProviderKey = normalizeOcrProvider(ocrConfig.current_provider).toLowerCase();
  const activeCreds = ocrConfig.credentials?.[activeProviderKey] || {};
  const currentOcrApiKey = activeCreds.api_key || '';
  const currentOcrModel = activeCreds.model || '';

  const setCurrentOcrApiKey = useCallback((apiKey) => {
    commitOcrConfig((current) => {
      const key = normalizeOcrProvider(current.current_provider).toLowerCase();
      const existing = current.credentials?.[key] || {};
      return {
        ...current,
        credentials: {
          ...current.credentials,
          [key]: {
            ...existing,
            api_key: apiKey || null,
          },
        },
      };
    }, { dirty: true });
  }, [commitOcrConfig]);

  const setCurrentOcrModel = useCallback((model) => {
    commitOcrConfig((current) => {
      const key = normalizeOcrProvider(current.current_provider).toLowerCase();
      const existing = current.credentials?.[key] || {};
      return {
        ...current,
        credentials: {
          ...current.credentials,
          [key]: {
            ...existing,
            model: model || null,
          },
        },
      };
    }, { dirty: true });
  }, [commitOcrConfig]);

  const saveOcrConfig = useCallback(async () => {
    const latest = ocrConfigRef.current;
    await invoke('update_ocr_config', { config: latest });
    commitOcrConfig(latest, { dirty: false });
  }, [commitOcrConfig]);

  const handleOcrTest = useCallback(async () => {
    const reqSeq = ++ocrTestSeqRef.current;
    const current = ocrConfigRef.current;
    const providerKey = normalizeOcrProvider(current.current_provider).toLowerCase();
    const creds = current.credentials?.[providerKey] || {};
    const requiresApiKey = !['Native', 'Local'].includes(current.current_provider);

    if (requiresApiKey && !creds.api_key) {
      setOcrTestResult({ success: false, message: t('settings.ocr.apiKeyRequired') });
      return;
    }

    setOcrTesting(true);
    setOcrTestResult(null);
    try {
      const testConfig = {
        ...current,
        enabled: true,
      };
      const available = await invoke('test_ocr_config', { config: testConfig });
      if (!mountedRef.current || reqSeq !== ocrTestSeqRef.current) return;
      setOcrTestResult(
        available
          ? { success: true, message: t('settings.ocr.testSuccess') }
          : { success: false, message: t('settings.ocr.serviceUnavailable') },
      );
    } catch (error) {
      if (!mountedRef.current || reqSeq !== ocrTestSeqRef.current) return;
      console.error('ocr test failed:', error);
      setOcrTestResult({ success: false, message: t('settings.ocr.testFailed', { error }) });
    } finally {
      if (mountedRef.current && reqSeq === ocrTestSeqRef.current) {
        setOcrTesting(false);
      }
    }
  }, [mountedRef, t]);

  return {
    ocrConfig,
    setOcrConfig,
    currentOcrApiKey,
    setCurrentOcrApiKey,
    currentOcrModel,
    setCurrentOcrModel,
    showOcrApiKey,
    setShowOcrApiKey,
    ocrTesting,
    ocrTestResult,
    hydrateOcrConfig,
    handleOcrTest,
    saveOcrConfig,
  };
}

export default useOcrIntegrationSettings;
