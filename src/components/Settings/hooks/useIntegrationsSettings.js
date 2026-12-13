import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../../../store/useAppStore';

const SUPPORTED_OCR_PROVIDERS = new Set(['Native', 'Local', 'SiliconFlow', 'DeepSeek']);
const normalizeOcrProvider = (provider) => (
  SUPPORTED_OCR_PROVIDERS.has(provider) ? provider : 'Native'
);

function useIntegrationsSettings({ t, onConfigChange, configsLoaded = false }) {
  const [aiConfig, setAiConfig] = useState({
    current_provider: { SiliconFlow: null },
    credentials: {},
    enabled: false,
  });
  const [ocrConfig, setOcrConfig] = useState({
    enabled: true,
    current_provider: 'Native',
    credentials: {},
    language: 'chi_sim+eng',
    auto_ocr: true,
  });
  const [mcpConfig, setMcpConfig] = useState({
    enabled: false,
    port: 38470,
    mode: 'http',
  });
  const [collectorConfig, setCollectorConfig] = useState({
    enabled: false,
    endpoint: '',
    token: '',
  });
  const [collectorTesting, setCollectorTesting] = useState(false);
  const [collectorTestResult, setCollectorTestResult] = useState(null);
  const [collectorStatus, setCollectorStatus] = useState({
    today_uploaded: 0,
    pending: 0,
    last_sync_at: null,
  });
  const [collectorSyncing, setCollectorSyncing] = useState(false);
  const [collectorSyncResult, setCollectorSyncResult] = useState(null);
  const [showCollectorToken, setShowCollectorToken] = useState(false);
  const [actualMcpPort, setActualMcpPort] = useState(38470);
  const [customName, setCustomName] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestResult, setAiTestResult] = useState(null);
  const [ocrTesting, setOcrTesting] = useState(false);
  const [ocrTestResult, setOcrTestResult] = useState(null);
  const [availableModels, setAvailableModels] = useState([]);
  const [currentAiApiKey, setCurrentAiApiKey] = useState('');
  const [currentAiModel, setCurrentAiModel] = useState('Qwen/Qwen2.5-7B-Instruct');
  const [showAiApiKey, setShowAiApiKey] = useState(false);
  const [currentOcrApiKey, setCurrentOcrApiKey] = useState('');
  const [currentOcrApiSecret, setCurrentOcrApiSecret] = useState('');
  const [currentOcrModel, setCurrentOcrModel] = useState('');
  const [showOcrApiKey, setShowOcrApiKey] = useState(false);
  const [copySuccess, setCopySuccess] = useState(false);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [refreshModelsResult, setRefreshModelsResult] = useState(null);
  const [modelInputMode, setModelInputMode] = useState('select');
  const [shareConfig, setShareConfig] = useState({
    relay_url: '',
    provider: 'Relay',
  });
  const [shareTestResult, setShareTestResult] = useState(null);
  const [shareTesting, setShareTesting] = useState(false);
  const [emailRelayConfig, setEmailRelayConfig] = useState({
    enabled: false,
    smtp_host: '',
    smtp_port: 465,
    encryption: 'tls',
    allow_insecure_certs: false,
    username: '',
    password: '',
    from_address: '',
    from_name: 'Qollect',
    default_recipients: [],
    send_to_self_by_default: true,
    subject_prefix: '[Qollect] ',
  });
  const [emailRelayTesting, setEmailRelayTesting] = useState(false);
  const [emailRelayTestResult, setEmailRelayTestResult] = useState(null);
  const [showEmailPassword, setShowEmailPassword] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState({
    ai: true, ocr: true, mcp: true, collector: true, share: true, emailRelay: true,
  });
  const [aiConfigLoadedVersion, setAiConfigLoadedVersion] = useState(0);
  const aiModelsLoadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const configsLoadedRef = useRef(configsLoaded);
  const loadedSectionsRef = useRef({
    ai: false,
    ocr: false,
    mcp: false,
    collector: false,
    share: false,
    emailRelay: false,
  });
  const refreshModelsTimerRef = useRef(null);
  const aiSaveQueueRef = useRef(Promise.resolve());

  useEffect(() => {
    configsLoadedRef.current = configsLoaded;
  }, [configsLoaded]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      aiModelsLoadSeqRef.current += 1;
      if (refreshModelsTimerRef.current) {
        clearTimeout(refreshModelsTimerRef.current);
        refreshModelsTimerRef.current = null;
      }
    };
  }, []);

  const toggleSection = (key) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const getProviderKey = (provider) => {
    if (typeof provider === 'string') {
      if (provider === 'SiliconFlow') return 'siliconflow';
      if (provider === 'Volcano') return 'volcano';
      if (provider === 'Alibaba') return 'alibaba';
      if (provider === 'OpenAI') return 'openai';
      if (provider === 'Gemini') return 'gemini';
      return provider.toLowerCase();
    }
    if (provider?.SiliconFlow !== undefined) return 'siliconflow';
    if (provider?.Volcano !== undefined) return 'volcano';
    if (provider?.Alibaba !== undefined) return 'alibaba';
    if (provider?.OpenAI !== undefined) return 'openai';
    if (provider?.Gemini !== undefined) return 'gemini';
    if (provider?.Custom) return `custom_${provider.Custom.name}`;
    return 'siliconflow';
  };

  const getAiProviderValue = () => {
    if (!aiConfig.current_provider) return 'SiliconFlow';
    if (typeof aiConfig.current_provider === 'string') {
      return aiConfig.current_provider;
    }
    if (aiConfig.current_provider.SiliconFlow !== undefined) return 'SiliconFlow';
    if (aiConfig.current_provider.Volcano !== undefined) return 'Volcano';
    if (aiConfig.current_provider.Alibaba !== undefined) return 'Alibaba';
    if (aiConfig.current_provider.OpenAI !== undefined) return 'OpenAI';
    if (aiConfig.current_provider.Gemini !== undefined) return 'Gemini';
    if (aiConfig.current_provider.Custom) return 'Custom';
    return 'SiliconFlow';
  };

  const activeAiProviderType = getAiProviderValue();
  const aiConfigRef = useRef(aiConfig);
  useEffect(() => {
    aiConfigRef.current = aiConfig;
  }, [aiConfig]);

  useEffect(() => {
    const latestAiConfig = aiConfigRef.current;
    if (!latestAiConfig.current_provider || aiConfigLoadedVersion === 0) return;

    const seq = ++aiModelsLoadSeqRef.current;
    const providerKey = getProviderKey(latestAiConfig.current_provider);
    const creds = latestAiConfig.credentials?.[providerKey];
    const provider = activeAiProviderType;
    const loadModels = async () => {
      try {
        const models = await invoke('get_ai_models', { provider });
        if (seq !== aiModelsLoadSeqRef.current) return;
        setAvailableModels(models);
        setCurrentAiApiKey(creds?.api_key || '');
        if (creds?.model) {
          setCurrentAiModel(creds.model);
        } else {
          const defaultModel = await invoke('get_default_ai_model', { provider });
          if (seq !== aiModelsLoadSeqRef.current) return;
          setCurrentAiModel(defaultModel);
        }
      } catch (error) {
        if (seq !== aiModelsLoadSeqRef.current) return;
        console.error('Settings operation failed:', error);
        setCurrentAiApiKey(creds?.api_key || '');
        setCurrentAiModel(creds?.model || '');
      }
    };

    loadModels();
    // Depend only on provider type and authoritative config load/switch version so typing in
    // Custom Name / Custom URL never re-fetches models or wipes the user's API key & model.
  }, [activeAiProviderType, aiConfigLoadedVersion]);

  const [prevOcrSync, setPrevOcrSync] = useState({
    provider: ocrConfig.current_provider,
    credentials: ocrConfig.credentials,
  });
  if (
    prevOcrSync.provider !== ocrConfig.current_provider
    || prevOcrSync.credentials !== ocrConfig.credentials
  ) {
    setPrevOcrSync({
      provider: ocrConfig.current_provider,
      credentials: ocrConfig.credentials,
    });
    if (ocrConfig.current_provider) {
      const providerKey = normalizeOcrProvider(ocrConfig.current_provider).toLowerCase();
      const creds = ocrConfig.credentials[providerKey];
      setCurrentOcrApiKey(creds?.api_key || '');
      setCurrentOcrApiSecret(creds?.api_secret || '');
      setCurrentOcrModel(creds?.model || '');
    }
  }

  const loadIntegrationConfigs = async () => {
    const safeLoad = (cmd) => invoke(cmd).then((value) => ({ ok: true, value })).catch((err) => {
      console.warn(`Failed to load ${cmd} in settings:`, err);
      return { ok: false, value: null };
    });

    const [aiRes, ocrRes, mcpRes, collectorRes, collectorStatusRes, liveMcpPortRes, shareRes, emailRelayRes] = await Promise.all([
      safeLoad('get_ai_config'),
      safeLoad('get_ocr_config'),
      safeLoad('get_mcp_config'),
      safeLoad('get_collector_config'),
      safeLoad('get_collector_upload_status'),
      safeLoad('get_mcp_current_port'),
      safeLoad('get_share_config'),
      safeLoad('get_email_relay_config'),
    ]);
    if (!mountedRef.current) return;

    loadedSectionsRef.current = {
      ai: aiRes.ok,
      ocr: ocrRes.ok,
      mcp: mcpRes.ok,
      collector: collectorRes.ok,
      share: shareRes.ok,
      emailRelay: emailRelayRes.ok || Boolean(useAppStore.getState().emailRelayConfig),
    };

    const effectiveEmailRelay = emailRelayRes.value || useAppStore.getState().emailRelayConfig;
    if (effectiveEmailRelay) {
      setEmailRelayConfig(effectiveEmailRelay);
    }

    if (aiRes.ok && aiRes.value) {
      const ai = aiRes.value;
      aiConfigRef.current = ai;
      setAiConfig(ai);
      setAiConfigLoadedVersion((v) => v + 1);
      if (ai.current_provider?.Custom) {
        setCustomName(ai.current_provider.Custom.name || '');
        setCustomUrl(ai.current_provider.Custom.base_url || '');
      }
    }

    if (ocrRes.ok && ocrRes.value) {
      setOcrConfig({
        ...ocrRes.value,
        current_provider: normalizeOcrProvider(ocrRes.value.current_provider),
      });
    }
    if (mcpRes.ok && mcpRes.value) {
      setMcpConfig(mcpRes.value);
      setActualMcpPort(liveMcpPortRes.value ?? mcpRes.value?.port ?? 38470);
    } else if (liveMcpPortRes.ok && liveMcpPortRes.value != null) {
      setActualMcpPort(liveMcpPortRes.value);
    }
    if (collectorRes.ok && collectorRes.value) {
      setCollectorConfig(collectorRes.value);
    }
    if (collectorStatusRes.ok && collectorStatusRes.value) {
      setCollectorStatus(collectorStatusRes.value);
    }
    if (shareRes.ok && shareRes.value) {
      setShareConfig({
        relay_url: shareRes.value.relay_url || '',
        provider: 'Relay',
      });
    }
  };

  const handleCollectorEnabledChange = async (enabled) => {
    if (!configsLoadedRef.current || !loadedSectionsRef.current.collector) return;
    const prev = collectorConfig;
    const updated = { ...prev, enabled };
    setCollectorConfig(updated);
    setCollectorTestResult(null);
    try {
      await invoke('update_collector_config', { config: updated });
      const status = await invoke('get_collector_upload_status');
      if (mountedRef.current) setCollectorStatus(status);
    } catch (error) {
      console.error('save collector config failed:', error);
      if (mountedRef.current) {
        setCollectorConfig(prev);
        setCollectorTestResult({ success: false, message: t('settings.collector.testFailed', { error: String(error) }) });
      }
    }
  };

  const handleCollectorTest = async () => {
    setCollectorTesting(true);
    setCollectorTestResult(null);
    try {
      await invoke('test_collector_connection', { config: collectorConfig });
      setCollectorTestResult({ success: true, message: t('settings.collector.testSuccess') });
    } catch (error) {
      setCollectorTestResult({ success: false, message: t('settings.collector.testFailed', { error }) });
    } finally {
      setCollectorTesting(false);
    }
  };

  const handleCollectorSync = async () => {
    setCollectorSyncing(true);
    setCollectorSyncResult(null);
    try {
      await invoke('update_collector_config', { config: collectorConfig });
      const result = await invoke('sync_collector_items');
      setCollectorStatus({
        today_uploaded: result.today_uploaded,
        pending: result.pending,
        last_sync_at: result.last_sync_at,
      });
      setCollectorConfig((current) => ({
        ...current,
        last_sync_at: result.last_sync_at,
      }));
      const failureReason = (result.failure_reasons || [])
        .slice(0, 3)
        .map(({ message, count }) => t('settings.collector.syncFailureReason', { message, count }))
        .join('；');
      setCollectorSyncResult({
        success: result.failed === 0,
        message: `${t('settings.collector.syncSuccess', {
          uploaded: result.uploaded,
          failed: result.failed,
          pending: result.pending,
        })}${failureReason ? ` ${failureReason}` : ''}`,
      });
    } catch (error) {
      setCollectorSyncResult({
        success: false,
        message: t('settings.collector.syncFailed', { error }),
      });
    } finally {
      setCollectorSyncing(false);
    }
  };

  const patchAiConfigImmediate = (patch) => {
    if (!configsLoadedRef.current || !loadedSectionsRef.current.ai) return Promise.resolve();
    const run = aiSaveQueueRef.current.catch(() => undefined).then(async () => {
      const current = aiConfigRef.current;
      const providerKey = getProviderKey(current.current_provider);
      const previous = current;
      const updated = {
        ...current,
        ...patch,
        credentials: {
          ...current.credentials,
          [providerKey]: {
            api_key: currentAiApiKey,
            model: currentAiModel,
          },
        },
      };
      aiConfigRef.current = updated;
      if (mountedRef.current) setAiConfig(updated);
      try {
        await invoke('update_ai_config', { config: updated });
        if (onConfigChange) onConfigChange();
      } catch (error) {
        console.error('save ai config failed:', error);
        aiConfigRef.current = previous;
        if (mountedRef.current) {
          setAiConfig(previous);
          setAiTestResult({ success: false, message: t('error.updateFailed', { error: String(error) }) });
        }
      }
    });
    aiSaveQueueRef.current = run;
    return run;
  };

  const handleAiEnabledChange = (enabled) => patchAiConfigImmediate({ enabled });

  const handleAutoTranslateEnabledChange = (auto_translate_enabled) => (
    patchAiConfigImmediate({ auto_translate_enabled })
  );

  const handleAutoTranslateSourceLangChange = (auto_translate_source_lang) => (
    patchAiConfigImmediate({ auto_translate_source_lang })
  );

  const handleAutoTranslateTargetLangChange = (auto_translate_target_lang) => (
    patchAiConfigImmediate({ auto_translate_target_lang })
  );

  const refreshMcpRuntimeState = async (fallbackPort) => {
    const [latestMcp, livePort] = await Promise.all([
      invoke('get_mcp_config').catch(() => null),
      invoke('get_mcp_current_port').catch(() => null),
    ]);
    if (!mountedRef.current) return;
    if (latestMcp) {
      setMcpConfig(latestMcp);
    }
    setActualMcpPort(livePort ?? latestMcp?.port ?? fallbackPort ?? 38470);
  };

  const handleMcpEnabledChange = async (enabled) => {
    if (!configsLoadedRef.current || !loadedSectionsRef.current.mcp) return;
    const prev = mcpConfig;
    const updated = { ...prev, enabled };
    setMcpConfig(updated);
    try {
      await invoke('update_mcp_config', { config: updated });
      await refreshMcpRuntimeState(updated.port);
    } catch (error) {
      console.error('save mcp config failed:', error);
      if (mountedRef.current) {
        setMcpConfig(prev);
      }
    }
  };

  const saveIntegrations = async () => {
    try {
      const latestAi = aiConfigRef.current;
      const aiProviderKey = getProviderKey(latestAi.current_provider);
      const aiConfigToSave = {
        ...latestAi,
        credentials: {
          ...latestAi.credentials,
          [aiProviderKey]: {
            api_key: currentAiApiKey,
            model: currentAiModel,
          },
        },
      };

      const ocrProviderKey = ocrConfig.current_provider.toLowerCase();
      const ocrConfigToSave = {
        ...ocrConfig,
        credentials: {
          ...ocrConfig.credentials,
          [ocrProviderKey]: {
            api_key: currentOcrApiKey || null,
            api_secret: currentOcrApiSecret || null,
            model: currentOcrModel || null,
          },
        },
      };

      const normalizedShare = {
        ...shareConfig,
        relay_url: String(shareConfig.relay_url || '').trim(),
      };

      const loaded = loadedSectionsRef.current;
      const saveTasks = [
        loaded.ai && { key: 'ai', name: 'AI', run: () => invoke('update_ai_config', { config: aiConfigToSave }) },
        loaded.ocr && { key: 'ocr', name: 'OCR', run: () => invoke('update_ocr_config', { config: ocrConfigToSave }) },
        loaded.mcp && { key: 'mcp', name: 'MCP', run: () => invoke('update_mcp_config', { config: mcpConfig }) },
        loaded.collector && { key: 'collector', name: 'Collector', run: () => invoke('update_collector_config', { config: collectorConfig }) },
        loaded.share && { key: 'share', name: 'Share', run: () => invoke('update_share_config', { config: normalizedShare }) },
        loaded.emailRelay && { key: 'emailRelay', name: 'Email Relay', run: () => invoke('update_email_relay_config', { config: emailRelayConfig }) },
      ].filter(Boolean);

      const results = await Promise.allSettled(saveTasks.map((task) => task.run()));
      const failedSections = [];
      let mcpSaved = false;
      results.forEach((result, index) => {
        const task = saveTasks[index];
        if (result.status === 'rejected') {
          failedSections.push(`${task.name}: ${String(result.reason)}`);
          return;
        }
        if (task.key === 'ai') {
          aiConfigRef.current = aiConfigToSave;
          if (mountedRef.current) setAiConfig(aiConfigToSave);
        } else if (task.key === 'ocr' && mountedRef.current) {
          setOcrConfig(ocrConfigToSave);
        } else if (task.key === 'mcp') {
          mcpSaved = true;
        } else if (task.key === 'share' && mountedRef.current) {
          setShareConfig(normalizedShare);
        } else if (task.key === 'emailRelay') {
          useAppStore.getState().setEmailRelayConfig(emailRelayConfig);
        }
      });

      if (mcpSaved) {
        await refreshMcpRuntimeState(mcpConfig.port);
      }

      if (failedSections.length > 0) {
        return { success: false, error: failedSections.join('\n') };
      }
      return { success: true };
    } catch (error) {
      console.error('save integrations config failed:', error);
      return { success: false, error };
    }
  };

  const handleAiTest = async () => {
    setAiTesting(true);
    setAiTestResult(null);
    try {
      const providerKey = getProviderKey(aiConfig.current_provider);
      const testConfig = {
        current_provider: aiConfig.current_provider,
        credentials: {
          ...aiConfig.credentials,
          [providerKey]: {
            api_key: currentAiApiKey,
            model: currentAiModel,
          },
        },
        enabled: true,
      };

      await invoke('test_ai_connection', { config: testConfig });
      setAiTestResult({ success: true, message: t('settings.ai.testSuccess') });
    } catch (error) {
      setAiTestResult({ success: false, message: t('settings.ai.testFailed', { error }) });
    } finally {
      setAiTesting(false);
    }
  };

  const handleOcrTest = async () => {
    setOcrTesting(true);
    setOcrTestResult(null);

    try {
      const requiresApiKey = !['Native', 'Local'].includes(ocrConfig.current_provider);
      if (requiresApiKey && !currentOcrApiKey) {
        console.error('api key is empty');
        setOcrTestResult({ success: false, message: t('settings.ocr.apiKeyRequired') });
        setOcrTesting(false);
        return;
      }

      const providerKey = ocrConfig.current_provider.toLowerCase();
      const testConfig = {
        ...ocrConfig,
        enabled: true,
        credentials: {
          ...ocrConfig.credentials,
          [providerKey]: {
            api_key: currentOcrApiKey || null,
            api_secret: currentOcrApiSecret || null,
            model: currentOcrModel || null,
          },
        },
      };
      const available = await invoke('test_ocr_config', { config: testConfig });

      if (available) {
        setOcrTestResult({ success: true, message: t('settings.ocr.testSuccess') });
      } else {
        setOcrTestResult({ success: false, message: t('settings.ocr.serviceUnavailable') });
      }
    } catch (error) {
      console.error('ocr test failed:', error);
      setOcrTestResult({ success: false, message: t('settings.ocr.testFailed', { error }) });
    } finally {
      setOcrTesting(false);
    }
  };

  const handleAiProviderChange = async (value) => {
    if (!configsLoadedRef.current || !loadedSectionsRef.current.ai) return;
    const seq = ++aiModelsLoadSeqRef.current;
    try {
      const current = aiConfigRef.current;
      const oldProviderKey = getProviderKey(current.current_provider);
      const resolvedCustomName = customName.trim() || t('settings.ai.providers.Custom');
      const newProvider = value === 'Custom'
        ? { Custom: { name: resolvedCustomName, base_url: customUrl || '' } }
        : value;
      // Combine credential preservation and provider switch in one atomic update so an invalid
      // Custom URL never traps the user from switching away to a built-in provider.
      const newConfig = {
        ...current,
        current_provider: newProvider,
        credentials: {
          ...current.credentials,
          [oldProviderKey]: {
            api_key: currentAiApiKey,
            model: currentAiModel,
          },
        },
      };
      await invoke('update_ai_config', { config: newConfig });
      const loadedConfig = await invoke('get_ai_config');
      if (!mountedRef.current || seq !== aiModelsLoadSeqRef.current) return;
      aiConfigRef.current = loadedConfig;
      setAiConfig(loadedConfig);
      if (loadedConfig?.current_provider?.Custom) {
        setCustomName(loadedConfig.current_provider.Custom.name || '');
        setCustomUrl(loadedConfig.current_provider.Custom.base_url || '');
      }
      setAiTestResult(null);
      setAiConfigLoadedVersion((v) => v + 1);
      setModelInputMode('select');
    } catch (error) {
      console.error('Settings operation failed:', error);
      if (mountedRef.current) {
        setAiTestResult({
          success: false,
          message: t('error.updateFailed', { error: String(error) }),
        });
      }
    }
  };

  const getProviderBaseUrl = () => {
    const provider = getAiProviderValue();
    const urls = {
      SiliconFlow: 'https://api.siliconflow.cn/v1',
      Volcano: 'https://ark.cn-beijing.volces.com/api/v3',
      Alibaba: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      OpenAI: 'https://api.openai.com/v1',
      Gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
    };
    if (provider === 'Custom') return customUrl || '';
    return urls[provider] || '';
  };

  const scheduleClearRefreshResult = () => {
    if (refreshModelsTimerRef.current) {
      clearTimeout(refreshModelsTimerRef.current);
    }
    refreshModelsTimerRef.current = setTimeout(() => {
      refreshModelsTimerRef.current = null;
      if (mountedRef.current) {
        setRefreshModelsResult(null);
      }
    }, 3000);
  };

  const handleRefreshModels = async () => {
    const baseUrl = getProviderBaseUrl();
    if (!baseUrl || !currentAiApiKey) {
      setRefreshModelsResult({ success: false, message: t('settings.ai.refreshFailed') });
      scheduleClearRefreshResult();
      return;
    }
    const seq = ++aiModelsLoadSeqRef.current;
    setRefreshingModels(true);
    setRefreshModelsResult(null);
    try {
      const models = await invoke('fetch_remote_models', { baseUrl, apiKey: currentAiApiKey });
      if (!mountedRef.current || seq !== aiModelsLoadSeqRef.current) return;
      if (models && models.length > 0) {
        setAvailableModels(models);
        setRefreshModelsResult({ success: true, message: t('settings.ai.refreshSuccess') });
      } else {
        setRefreshModelsResult({ success: false, message: t('settings.ai.refreshFailed') });
      }
    } catch (error) {
      if (!mountedRef.current || seq !== aiModelsLoadSeqRef.current) return;
      console.error('Fetch remote models failed:', error);
      setRefreshModelsResult({ success: false, message: t('settings.ai.refreshFailed') });
    } finally {
      if (mountedRef.current && seq === aiModelsLoadSeqRef.current) {
        setRefreshingModels(false);
        scheduleClearRefreshResult();
      }
    }
  };

  const handleEmailRelayEnabledChange = async (enabled) => {
    if (!configsLoadedRef.current || !loadedSectionsRef.current.emailRelay) return;
    const prev = emailRelayConfig;
    const updated = { ...prev, enabled };
    setEmailRelayConfig(updated);
    setEmailRelayTestResult(null);
    if (enabled) {
      setCollapsedSections((sections) => ({ ...sections, emailRelay: false }));
      // When enabling before SMTP host / from_address are filled in, keep locally expanded
      // so the user can fill credentials and click Save instead of failing backend validation immediately.
      if (!String(updated.smtp_host || '').trim() || !String(updated.from_address || '').trim()) {
        return;
      }
    }
    try {
      await invoke('update_email_relay_config', { config: updated });
      useAppStore.getState().setEmailRelayConfig(updated);
      onConfigChange?.();
    } catch (err) {
      console.error('Failed to update email relay config', err);
      if (mountedRef.current) {
        setEmailRelayConfig(prev);
        setEmailRelayTestResult({ success: false, message: String(err) });
      }
    }
  };

  const handleUpdateEmailRelayConfig = (newConfig) => {
    setEmailRelayConfig(newConfig);
  };

  const handleEmailRelayTest = async () => {
    setEmailRelayTesting(true);
    setEmailRelayTestResult(null);
    try {
      const res = await invoke('test_email_relay_connection', {
        config: emailRelayConfig,
        testRecipient: emailRelayConfig.from_address || null,
      });
      setEmailRelayTestResult({ success: true, message: res });
    } catch (err) {
      setEmailRelayTestResult({ success: false, message: String(err) });
    } finally {
      setEmailRelayTesting(false);
    }
  };

  return {
    aiConfig,
    setAiConfig,
    ocrConfig,
    setOcrConfig,
    mcpConfig,
    setMcpConfig,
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
    customName,
    setCustomName,
    customUrl,
    setCustomUrl,
    aiTesting,
    aiTestResult,
    ocrTesting,
    ocrTestResult,
    availableModels,
    currentAiApiKey,
    setCurrentAiApiKey,
    currentAiModel,
    setCurrentAiModel,
    showAiApiKey,
    setShowAiApiKey,
    currentOcrApiKey,
    setCurrentOcrApiKey,
    currentOcrApiSecret,
    setCurrentOcrApiSecret,
    currentOcrModel,
    setCurrentOcrModel,
    showOcrApiKey,
    setShowOcrApiKey,
    copySuccess,
    setCopySuccess,
    refreshingModels,
    refreshModelsResult,
    modelInputMode,
    setModelInputMode,
    shareConfig,
    setShareConfig,
    shareTestResult,
    setShareTestResult,
    shareTesting,
    setShareTesting,
    collapsedSections,
    toggleSection,
    loadIntegrationConfigs,
    handleAiEnabledChange,
    handleAutoTranslateEnabledChange,
    handleAutoTranslateSourceLangChange,
    handleAutoTranslateTargetLangChange,
    handleMcpEnabledChange,
    handleCollectorEnabledChange,
    handleCollectorTest,
    handleCollectorSync,
    saveIntegrations,
    getAiProviderValue,
    handleAiProviderChange,
    handleRefreshModels,
    handleAiTest,
    handleOcrTest,
    emailRelayConfig,
    setEmailRelayConfig: handleUpdateEmailRelayConfig,
    emailRelayTesting,
    emailRelayTestResult,
    showEmailPassword,
    setShowEmailPassword,
    handleEmailRelayEnabledChange,
    handleEmailRelayTest,
  };
}

export default useIntegrationsSettings;
