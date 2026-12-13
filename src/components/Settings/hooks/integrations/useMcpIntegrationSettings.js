import { useCallback, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

const DEFAULT_MCP_CONFIG = {
  enabled: false,
  port: 38470,
  mode: 'http',
};

function useMcpIntegrationSettings({
  t,
  mountedRef,
  configsLoadedRef,
  loadedSectionsRef,
  markDirty,
}) {
  const [mcpConfig, setMcpConfigState] = useState(DEFAULT_MCP_CONFIG);
  const mcpConfigRef = useRef(DEFAULT_MCP_CONFIG);
  const [actualMcpPort, setActualMcpPort] = useState(38470);
  const [copySuccess, setCopySuccess] = useState(false);
  const [mcpError, setMcpError] = useState('');
  const mcpSaveQueueRef = useRef(Promise.resolve());

  const commitMcpConfig = useCallback((nextOrUpdater, { dirty = false } = {}) => {
    const prev = mcpConfigRef.current;
    const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
    mcpConfigRef.current = next;
    if (mountedRef.current) {
      setMcpConfigState(next);
    }
    if (dirty) {
      markDirty?.();
    }
    return next;
  }, [markDirty, mountedRef]);

  const setMcpConfig = useCallback((nextOrUpdater) => {
    setMcpError('');
    commitMcpConfig(nextOrUpdater, { dirty: true });
  }, [commitMcpConfig]);

  const hydrateMcpConfig = useCallback((loadedMcp, livePort) => {
    if (loadedMcp) {
      commitMcpConfig(loadedMcp, { dirty: false });
      setActualMcpPort(livePort ?? loadedMcp.port ?? 38470);
    } else if (livePort != null) {
      setActualMcpPort(livePort);
    }
  }, [commitMcpConfig]);

  const refreshMcpRuntimeState = useCallback(async (fallbackPort) => {
    const [latestMcp, livePort] = await Promise.all([
      invoke('get_mcp_config').catch(() => null),
      invoke('get_mcp_current_port').catch(() => null),
    ]);
    if (!mountedRef.current) return;
    if (latestMcp) {
      // Preserve any concurrent user port/mode edits while syncing server-managed runtime fields.
      commitMcpConfig((current) => ({
        ...current,
        enabled: latestMcp.enabled,
        ...(latestMcp.auth_token !== undefined ? { auth_token: latestMcp.auth_token } : {}),
      }), { dirty: false });
    }
    setActualMcpPort(livePort ?? latestMcp?.port ?? fallbackPort ?? 38470);
  }, [commitMcpConfig, mountedRef]);

  const enqueueMcpMutation = useCallback((task) => {
    const run = mcpSaveQueueRef.current.catch(() => undefined).then(task);
    mcpSaveQueueRef.current = run;
    return run;
  }, []);

  const handleMcpEnabledChange = useCallback((enabled) => {
    if (!configsLoadedRef.current || !loadedSectionsRef.current.mcp) return Promise.resolve();
    return enqueueMcpMutation(async () => {
      const prev = mcpConfigRef.current;
      const updated = { ...prev, enabled };
      commitMcpConfig(updated, { dirty: false });
      if (mountedRef.current) setMcpError('');
      try {
        await invoke('update_mcp_config', { config: updated });
        await refreshMcpRuntimeState(updated.port);
      } catch (error) {
        console.error('save mcp config failed:', error);
        commitMcpConfig((current) => ({ ...current, enabled: prev.enabled }), { dirty: false });
        if (mountedRef.current) {
          setMcpError(t('error.updateFailed', { error: String(error) }));
        }
      }
    });
  }, [commitMcpConfig, configsLoadedRef, enqueueMcpMutation, loadedSectionsRef, mountedRef, refreshMcpRuntimeState, t]);

  const saveMcpConfig = useCallback(() => (
    enqueueMcpMutation(async () => {
      const latest = mcpConfigRef.current;
      await invoke('update_mcp_config', { config: latest });
      await refreshMcpRuntimeState(latest.port);
    })
  ), [enqueueMcpMutation, refreshMcpRuntimeState]);

  return {
    mcpConfig,
    setMcpConfig,
    actualMcpPort,
    copySuccess,
    setCopySuccess,
    mcpError,
    hydrateMcpConfig,
    handleMcpEnabledChange,
    saveMcpConfig,
  };
}

export default useMcpIntegrationSettings;
