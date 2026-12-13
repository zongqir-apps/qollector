import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

const BUILTIN_PROVIDER_KEYS = {
  SiliconFlow: 'siliconflow',
  Volcano: 'volcano',
  Alibaba: 'alibaba',
  OpenAI: 'openai',
  Gemini: 'gemini',
};

const BUILTIN_PROVIDER_BASE_URLS = {
  SiliconFlow: 'https://api.siliconflow.cn/v1',
  Volcano: 'https://ark.cn-beijing.volces.com/api/v3',
  Alibaba: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  OpenAI: 'https://api.openai.com/v1',
  Gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
};

export const getAiProviderKey = (provider) => {
  if (typeof provider === 'string') {
    return BUILTIN_PROVIDER_KEYS[provider] || provider.toLowerCase();
  }
  if (provider?.SiliconFlow !== undefined) return 'siliconflow';
  if (provider?.Volcano !== undefined) return 'volcano';
  if (provider?.Alibaba !== undefined) return 'alibaba';
  if (provider?.OpenAI !== undefined) return 'openai';
  if (provider?.Gemini !== undefined) return 'gemini';
  if (provider?.Custom) return `custom_${provider.Custom.name || ''}`;
  return 'siliconflow';
};

export const getAiProviderType = (provider) => {
  if (!provider) return 'SiliconFlow';
  if (typeof provider === 'string') return provider;
  if (provider.SiliconFlow !== undefined) return 'SiliconFlow';
  if (provider.Volcano !== undefined) return 'Volcano';
  if (provider.Alibaba !== undefined) return 'Alibaba';
  if (provider.OpenAI !== undefined) return 'OpenAI';
  if (provider.Gemini !== undefined) return 'Gemini';
  if (provider.Custom) return 'Custom';
  return 'SiliconFlow';
};

const DEFAULT_AI_CONFIG = {
  current_provider: 'SiliconFlow',
  credentials: {},
  enabled: false,
};

function useAiIntegrationSettings({
  t,
  onConfigChange,
  mountedRef,
  configsLoadedRef,
  loadedSectionsRef,
  markDirty,
}) {
  const [aiConfig, setAiConfigState] = useState(DEFAULT_AI_CONFIG);
  const aiConfigRef = useRef(DEFAULT_AI_CONFIG);
  const [customName, setCustomNameState] = useState('');
  const [customUrl, setCustomUrlState] = useState('');
  const [showAiApiKey, setShowAiApiKey] = useState(false);
  const [availableModels, setAvailableModels] = useState([]);
  const [modelInputMode, setModelInputMode] = useState('select');
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [refreshModelsResult, setRefreshModelsResult] = useState(null);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestResult, setAiTestResult] = useState(null);
  const [aiConfigLoadedVersion, setAiConfigLoadedVersion] = useState(0);

  const aiModelsLoadSeqRef = useRef(0);
  const aiRefreshModelsSeqRef = useRef(0);
  const aiTestSeqRef = useRef(0);
  const aiSaveQueueRef = useRef(Promise.resolve());
  const refreshModelsTimerRef = useRef(null);
  const userEditedModelRef = useRef(false);

  const commitAiConfig = useCallback((nextOrUpdater, { dirty = false } = {}) => {
    const prev = aiConfigRef.current;
    const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
    aiConfigRef.current = next;
    if (mountedRef.current) {
      setAiConfigState(next);
    }
    if (dirty) {
      markDirty?.();
    }
    return next;
  }, [markDirty, mountedRef]);

  useEffect(() => () => {
    aiModelsLoadSeqRef.current += 1;
    aiRefreshModelsSeqRef.current += 1;
    aiTestSeqRef.current += 1;
    if (refreshModelsTimerRef.current) {
      clearTimeout(refreshModelsTimerRef.current);
      refreshModelsTimerRef.current = null;
    }
  }, []);

  const activeProviderKey = getAiProviderKey(aiConfig.current_provider);
  const activeCredentials = aiConfig.credentials?.[activeProviderKey] || {};
  const currentAiApiKey = activeCredentials.api_key || '';
  const currentAiModel = activeCredentials.model || '';
  const activeAiProviderType = getAiProviderType(aiConfig.current_provider);

  const getAiProviderValue = useCallback(() => getAiProviderType(aiConfigRef.current.current_provider), []);

  const setCurrentAiApiKey = useCallback((apiKey) => {
    commitAiConfig((current) => {
      const key = getAiProviderKey(current.current_provider);
      const existing = current.credentials?.[key] || {};
      return {
        ...current,
        credentials: {
          ...current.credentials,
          [key]: {
            ...existing,
            api_key: apiKey,
          },
        },
      };
    }, { dirty: true });
  }, [commitAiConfig]);

  const setCurrentAiModel = useCallback((model) => {
    userEditedModelRef.current = true;
    commitAiConfig((current) => {
      const key = getAiProviderKey(current.current_provider);
      const existing = current.credentials?.[key] || {};
      return {
        ...current,
        credentials: {
          ...current.credentials,
          [key]: {
            ...existing,
            model,
          },
        },
      };
    }, { dirty: true });
  }, [commitAiConfig]);

  const setCustomName = useCallback((nextName) => {
    setCustomNameState(nextName);
    commitAiConfig((current) => {
      const oldKey = getAiProviderKey(current.current_provider);
      const currentCustom = typeof current.current_provider === 'object' && current.current_provider?.Custom
        ? current.current_provider.Custom
        : { name: '', base_url: '' };
      const nextProvider = { Custom: { ...currentCustom, name: nextName } };
      const nextKey = getAiProviderKey(nextProvider);
      const nextCredentials = { ...current.credentials };
      if (oldKey !== nextKey) {
        const prevCreds = nextCredentials[oldKey] || { api_key: '', model: '' };
        const existingTarget = nextCredentials[nextKey];
        const targetHasSavedCreds = Boolean(existingTarget?.api_key || existingTarget?.model);
        // Never overwrite or delete another saved custom provider's credentials while typing a new name.
        if (!targetHasSavedCreds) {
          nextCredentials[nextKey] = { ...prevCreds };
        }
      }
      return {
        ...current,
        current_provider: nextProvider,
        credentials: nextCredentials,
      };
    }, { dirty: true });
  }, [commitAiConfig]);

  const setCustomUrl = useCallback((nextUrl) => {
    setCustomUrlState(nextUrl);
    commitAiConfig((current) => {
      const currentCustom = typeof current.current_provider === 'object' && current.current_provider?.Custom
        ? current.current_provider.Custom
        : { name: customName, base_url: '' };
      return {
        ...current,
        current_provider: {
          Custom: { ...currentCustom, base_url: nextUrl },
        },
      };
    }, { dirty: true });
  }, [commitAiConfig, customName]);

  const setAiConfig = useCallback((nextOrUpdater) => {
    commitAiConfig(nextOrUpdater, { dirty: true });
  }, [commitAiConfig]);

  const hydrateAiConfig = useCallback((loadedAi) => {
    if (!loadedAi) return;
    userEditedModelRef.current = false;
    commitAiConfig(loadedAi, { dirty: false });
    if (loadedAi.current_provider?.Custom) {
      setCustomNameState(loadedAi.current_provider.Custom.name || '');
      setCustomUrlState(loadedAi.current_provider.Custom.base_url || '');
    }
    setAiConfigLoadedVersion((v) => v + 1);
  }, [commitAiConfig]);

  useEffect(() => {
    const latestAi = aiConfigRef.current;
    if (!latestAi.current_provider || aiConfigLoadedVersion === 0) return;

    const seq = ++aiModelsLoadSeqRef.current;
    const providerKey = getAiProviderKey(latestAi.current_provider);
    const provider = activeAiProviderType;
    userEditedModelRef.current = false;

    const loadModels = async () => {
      try {
        const models = await invoke('get_ai_models', { provider });
        if (!mountedRef.current || seq !== aiModelsLoadSeqRef.current) return;
        setAvailableModels(Array.isArray(models) ? models : []);

        const liveCreds = aiConfigRef.current.credentials?.[providerKey];
        if (!liveCreds?.model && !userEditedModelRef.current) {
          const defaultModel = await invoke('get_default_ai_model', { provider });
          if (!mountedRef.current || seq !== aiModelsLoadSeqRef.current || userEditedModelRef.current) return;
          if (defaultModel) {
            commitAiConfig((current) => {
              if (getAiProviderKey(current.current_provider) !== providerKey) return current;
              const existing = current.credentials?.[providerKey] || {};
              if (existing.model) return current;
              return {
                ...current,
                credentials: {
                  ...current.credentials,
                  [providerKey]: {
                    ...existing,
                    model: defaultModel,
                  },
                },
              };
            }, { dirty: false });
          }
        }
      } catch (error) {
        if (!mountedRef.current || seq !== aiModelsLoadSeqRef.current) return;
        console.error('Settings operation failed:', error);
      }
    };

    void loadModels();
  }, [activeAiProviderType, aiConfigLoadedVersion, commitAiConfig, mountedRef]);

  const enqueueAiMutation = useCallback((task) => {
    const run = aiSaveQueueRef.current.catch(() => undefined).then(task);
    aiSaveQueueRef.current = run;
    return run;
  }, []);

  const patchAiConfigImmediate = useCallback((patch) => {
    if (!configsLoadedRef.current || !loadedSectionsRef.current.ai) return Promise.resolve();
    return enqueueAiMutation(async () => {
      const previous = aiConfigRef.current;
      const updated = { ...previous, ...patch };
      commitAiConfig(updated, { dirty: false });
      try {
        await invoke('update_ai_config', { config: updated });
        onConfigChange?.();
      } catch (error) {
        console.error('save ai config failed:', error);
        commitAiConfig((current) => {
          const rolledBack = { ...current };
          for (const key of Object.keys(patch)) {
            rolledBack[key] = previous[key];
          }
          return rolledBack;
        }, { dirty: false });
        if (mountedRef.current) {
          setAiTestResult({ success: false, message: t('error.updateFailed', { error: String(error) }) });
        }
      }
    });
  }, [commitAiConfig, configsLoadedRef, enqueueAiMutation, loadedSectionsRef, mountedRef, onConfigChange, t]);

  const handleAiEnabledChange = useCallback((enabled) => patchAiConfigImmediate({ enabled }), [patchAiConfigImmediate]);
  const handleAutoTranslateEnabledChange = useCallback(
    (auto_translate_enabled) => patchAiConfigImmediate({ auto_translate_enabled }),
    [patchAiConfigImmediate],
  );
  const handleAutoTranslateSourceLangChange = useCallback(
    (auto_translate_source_lang) => patchAiConfigImmediate({ auto_translate_source_lang }),
    [patchAiConfigImmediate],
  );
  const handleAutoTranslateTargetLangChange = useCallback(
    (auto_translate_target_lang) => patchAiConfigImmediate({ auto_translate_target_lang }),
    [patchAiConfigImmediate],
  );

  const handleAiProviderChange = useCallback((value) => {
    if (!configsLoadedRef.current || !loadedSectionsRef.current.ai) return Promise.resolve();
    const seq = ++aiModelsLoadSeqRef.current;
    aiRefreshModelsSeqRef.current += 1;
    setRefreshingModels(false);
    return enqueueAiMutation(async () => {
      try {
        const current = aiConfigRef.current;
        const resolvedCustomName = customName.trim() || t('settings.ai.providers.Custom');
        const newProvider = value === 'Custom'
          ? { Custom: { name: resolvedCustomName, base_url: customUrl || '' } }
          : value;
        const newConfig = {
          ...current,
          current_provider: newProvider,
        };
        await invoke('update_ai_config', { config: newConfig });
        const loadedConfig = await invoke('get_ai_config');
        if (!mountedRef.current || seq !== aiModelsLoadSeqRef.current) return;
        userEditedModelRef.current = false;
        commitAiConfig(loadedConfig, { dirty: false });
        if (loadedConfig?.current_provider?.Custom) {
          setCustomNameState(loadedConfig.current_provider.Custom.name || '');
          setCustomUrlState(loadedConfig.current_provider.Custom.base_url || '');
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
    });
  }, [commitAiConfig, configsLoadedRef, customName, customUrl, enqueueAiMutation, loadedSectionsRef, mountedRef, t]);

  const saveAiConfig = useCallback(() => (
    enqueueAiMutation(async () => {
      const latest = aiConfigRef.current;
      await invoke('update_ai_config', { config: latest });
      commitAiConfig(latest, { dirty: false });
    })
  ), [commitAiConfig, enqueueAiMutation]);

  const scheduleClearRefreshResult = useCallback(() => {
    if (refreshModelsTimerRef.current) {
      clearTimeout(refreshModelsTimerRef.current);
    }
    refreshModelsTimerRef.current = setTimeout(() => {
      refreshModelsTimerRef.current = null;
      if (mountedRef.current) {
        setRefreshModelsResult(null);
      }
    }, 3000);
  }, [mountedRef]);

  const handleRefreshModels = useCallback(async () => {
    const current = aiConfigRef.current;
    const currentProvider = current.current_provider;
    const providerType = getAiProviderType(currentProvider);
    const customProviderUrl = currentProvider && typeof currentProvider === 'object'
      ? (/** @type {any} */ (currentProvider).Custom?.base_url || '')
      : '';
    const baseUrl = providerType === 'Custom'
      ? (customProviderUrl || customUrl || '')
      : (BUILTIN_PROVIDER_BASE_URLS[providerType] || '');
    const apiKey = current.credentials?.[getAiProviderKey(current.current_provider)]?.api_key || '';

    if (!baseUrl || !apiKey) {
      setRefreshModelsResult({ success: false, message: t('settings.ai.refreshFailed') });
      scheduleClearRefreshResult();
      return;
    }

    const refreshSeq = ++aiRefreshModelsSeqRef.current;
    const providerSeq = aiModelsLoadSeqRef.current;
    setRefreshingModels(true);
    setRefreshModelsResult(null);
    try {
      const models = await invoke('fetch_remote_models', { baseUrl, apiKey });
      if (
        !mountedRef.current
        || refreshSeq !== aiRefreshModelsSeqRef.current
        || providerSeq !== aiModelsLoadSeqRef.current
      ) {
        return;
      }
      if (Array.isArray(models) && models.length > 0) {
        setAvailableModels(models);
        setRefreshModelsResult({ success: true, message: t('settings.ai.refreshSuccess') });
      } else {
        setRefreshModelsResult({ success: false, message: t('settings.ai.refreshFailed') });
      }
    } catch (error) {
      if (
        !mountedRef.current
        || refreshSeq !== aiRefreshModelsSeqRef.current
        || providerSeq !== aiModelsLoadSeqRef.current
      ) {
        return;
      }
      console.error('Fetch remote models failed:', error);
      setRefreshModelsResult({ success: false, message: t('settings.ai.refreshFailed') });
    } finally {
      if (mountedRef.current && refreshSeq === aiRefreshModelsSeqRef.current) {
        setRefreshingModels(false);
        scheduleClearRefreshResult();
      }
    }
  }, [customUrl, mountedRef, scheduleClearRefreshResult, t]);

  const handleAiTest = useCallback(async () => {
    const reqSeq = ++aiTestSeqRef.current;
    setAiTesting(true);
    setAiTestResult(null);
    try {
      const current = aiConfigRef.current;
      const testConfig = {
        ...current,
        enabled: true,
      };
      await invoke('test_ai_connection', { config: testConfig });
      if (!mountedRef.current || reqSeq !== aiTestSeqRef.current) return;
      setAiTestResult({ success: true, message: t('settings.ai.testSuccess') });
    } catch (error) {
      if (!mountedRef.current || reqSeq !== aiTestSeqRef.current) return;
      setAiTestResult({ success: false, message: t('settings.ai.testFailed', { error }) });
    } finally {
      if (mountedRef.current && reqSeq === aiTestSeqRef.current) {
        setAiTesting(false);
      }
    }
  }, [mountedRef, t]);

  return {
    aiConfig,
    setAiConfig,
    customName,
    setCustomName,
    customUrl,
    setCustomUrl,
    currentAiApiKey,
    setCurrentAiApiKey,
    currentAiModel,
    setCurrentAiModel,
    showAiApiKey,
    setShowAiApiKey,
    availableModels,
    modelInputMode,
    setModelInputMode,
    refreshingModels,
    refreshModelsResult,
    aiTesting,
    aiTestResult,
    getAiProviderValue,
    hydrateAiConfig,
    handleAiEnabledChange,
    handleAutoTranslateEnabledChange,
    handleAutoTranslateSourceLangChange,
    handleAutoTranslateTargetLangChange,
    handleAiProviderChange,
    handleRefreshModels,
    handleAiTest,
    saveAiConfig,
  };
}

export default useAiIntegrationSettings;
