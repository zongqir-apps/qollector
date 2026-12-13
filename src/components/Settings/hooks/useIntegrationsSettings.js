import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../../../store/useAppStore';
import { getEmailRelayConfig } from '../../../services/emailRelayService';
import useIsMounted from '../../hooks/useIsMounted';
import useAiIntegrationSettings from './integrations/useAiIntegrationSettings';
import useOcrIntegrationSettings from './integrations/useOcrIntegrationSettings';
import useMcpIntegrationSettings from './integrations/useMcpIntegrationSettings';
import useCollectorIntegrationSettings from './integrations/useCollectorIntegrationSettings';
import useEmailRelayIntegrationSettings from './integrations/useEmailRelayIntegrationSettings';

function useIntegrationsSettings({ t, onConfigChange, configsLoaded = false }) {
  const mountedRef = useIsMounted();
  const configsLoadedRef = useRef(configsLoaded);
  const loadedSectionsRef = useRef({
    ai: false,
    ocr: false,
    mcp: false,
    collector: false,
    share: false,
    emailRelay: false,
  });

  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const markDirty = useCallback(() => {
    setHasUnsavedChanges(true);
  }, []);

  const [collapsedSections, setCollapsedSections] = useState({
    ai: true, ocr: true, mcp: true, collector: true, share: true, emailRelay: true,
  });
  const [shareConfig, setShareConfigState] = useState({
    relay_url: '',
    provider: 'Relay',
  });
  const shareConfigRef = useRef({ relay_url: '', provider: 'Relay' });
  const [shareTestResult, setShareTestResult] = useState(null);
  const [shareTesting, setShareTesting] = useState(false);

  useEffect(() => {
    configsLoadedRef.current = configsLoaded;
  }, [configsLoaded]);

  const setShareConfig = useCallback((nextOrUpdater) => {
    const prev = shareConfigRef.current;
    const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
    shareConfigRef.current = next;
    setShareConfigState(next);
    setHasUnsavedChanges(true);
  }, []);

  const toggleSection = useCallback((key) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const ai = useAiIntegrationSettings({
    t,
    onConfigChange,
    mountedRef,
    configsLoadedRef,
    loadedSectionsRef,
    markDirty,
  });

  const ocr = useOcrIntegrationSettings({
    t,
    mountedRef,
    markDirty,
  });

  const mcp = useMcpIntegrationSettings({
    t,
    mountedRef,
    configsLoadedRef,
    loadedSectionsRef,
    markDirty,
  });

  const collector = useCollectorIntegrationSettings({
    t,
    mountedRef,
    configsLoadedRef,
    loadedSectionsRef,
    markDirty,
  });

  const emailRelay = useEmailRelayIntegrationSettings({
    onConfigChange,
    mountedRef,
    configsLoadedRef,
    loadedSectionsRef,
    setCollapsedSections,
    markDirty,
  });

  const loadIntegrationConfigs = useCallback(async () => {
    const safeInvoke = (cmd) => invoke(cmd)
      .then((value) => ({ ok: true, value }))
      .catch((err) => {
        console.warn(`Failed to load ${cmd} in settings:`, err);
        return { ok: false, value: null };
      });

    const safeEmailLoad = getEmailRelayConfig()
      .then((value) => ({ ok: true, value }))
      .catch((err) => {
        console.warn('Failed to load get_email_relay_config in settings:', err);
        return { ok: false, value: null };
      });

    const [
      aiRes,
      ocrRes,
      mcpRes,
      collectorRes,
      collectorStatusRes,
      liveMcpPortRes,
      shareRes,
      emailRelayRes,
    ] = await Promise.all([
      safeInvoke('get_ai_config'),
      safeInvoke('get_ocr_config'),
      safeInvoke('get_mcp_config'),
      safeInvoke('get_collector_config'),
      safeInvoke('get_collector_upload_status'),
      safeInvoke('get_mcp_current_port'),
      safeInvoke('get_share_config'),
      safeEmailLoad,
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
      emailRelay.hydrateEmailRelayConfig(effectiveEmailRelay);
    }
    if (aiRes.ok && aiRes.value) {
      ai.hydrateAiConfig(aiRes.value);
    }
    if (ocrRes.ok && ocrRes.value) {
      ocr.hydrateOcrConfig(ocrRes.value);
    }
    mcp.hydrateMcpConfig(mcpRes.ok ? mcpRes.value : null, liveMcpPortRes.ok ? liveMcpPortRes.value : null);
    collector.hydrateCollectorConfig(
      collectorRes.ok ? collectorRes.value : null,
      collectorStatusRes.ok ? collectorStatusRes.value : null,
    );
    if (shareRes.ok && shareRes.value) {
      const normalized = {
        relay_url: shareRes.value.relay_url || '',
        provider: 'Relay',
      };
      shareConfigRef.current = normalized;
      setShareConfigState(normalized);
    }
    setHasUnsavedChanges(false);
  }, [ai, collector, emailRelay, mcp, mountedRef, ocr]);

  const saveIntegrations = useCallback(async () => {
    try {
      const normalizedShare = {
        ...shareConfigRef.current,
        relay_url: String(shareConfigRef.current.relay_url || '').trim(),
      };

      const loaded = loadedSectionsRef.current;
      const saveTasks = [
        loaded.ai && { key: 'ai', name: t('settings.tabs.ai'), run: () => ai.saveAiConfig() },
        loaded.ocr && { key: 'ocr', name: t('settings.tabs.ocr'), run: () => ocr.saveOcrConfig() },
        loaded.mcp && { key: 'mcp', name: t('settings.tabs.mcp'), run: () => mcp.saveMcpConfig() },
        loaded.collector && { key: 'collector', name: t('settings.collector.title'), run: () => collector.saveCollectorConfig() },
        loaded.share && {
          key: 'share',
          name: t('settings.tabs.share'),
          run: async () => {
            await invoke('update_share_config', { config: normalizedShare });
            shareConfigRef.current = normalizedShare;
            if (mountedRef.current) setShareConfigState(normalizedShare);
          },
        },
        loaded.emailRelay && {
          key: 'emailRelay',
          name: t('settings.emailRelay.title'),
          run: () => emailRelay.saveEmailRelayConfig(),
        },
      ].filter(Boolean);

      const results = await Promise.allSettled(saveTasks.map((task) => task.run()));
      const failedSections = [];
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          const task = saveTasks[index];
          failedSections.push(`${task.name}: ${String(result.reason)}`);
        }
      });

      if (failedSections.length > 0) {
        return { success: false, error: failedSections.join('\n') };
      }
      if (mountedRef.current) {
        setHasUnsavedChanges(false);
      }
      return { success: true };
    } catch (error) {
      console.error('save integrations config failed:', error);
      return { success: false, error };
    }
  }, [ai, collector, emailRelay, mcp, mountedRef, ocr, t]);

  return {
    ...ai,
    ...ocr,
    ...mcp,
    ...collector,
    ...emailRelay,
    shareConfig,
    setShareConfig,
    shareTestResult,
    setShareTestResult,
    shareTesting,
    setShareTesting,
    collapsedSections,
    toggleSection,
    hasUnsavedChanges,
    loadIntegrationConfigs,
    saveIntegrations,
  };
}

export default useIntegrationsSettings;
