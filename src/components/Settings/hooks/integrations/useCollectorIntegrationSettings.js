import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

const DEFAULT_COLLECTOR_CONFIG = {
  enabled: false,
  endpoint: '',
  token: '',
};

const DEFAULT_COLLECTOR_STATUS = {
  today_uploaded: 0,
  pending: 0,
  last_sync_at: null,
};

function useCollectorIntegrationSettings({
  t,
  mountedRef,
  configsLoadedRef,
  loadedSectionsRef,
  markDirty,
}) {
  const [collectorConfig, setCollectorConfigState] = useState(DEFAULT_COLLECTOR_CONFIG);
  const collectorConfigRef = useRef(DEFAULT_COLLECTOR_CONFIG);
  const [collectorStatus, setCollectorStatus] = useState(DEFAULT_COLLECTOR_STATUS);
  const [collectorTesting, setCollectorTesting] = useState(false);
  const [collectorTestResult, setCollectorTestResult] = useState(null);
  const [collectorSyncing, setCollectorSyncing] = useState(false);
  const [collectorSyncResult, setCollectorSyncResult] = useState(null);
  const [showCollectorToken, setShowCollectorToken] = useState(false);

  const collectorSaveQueueRef = useRef(Promise.resolve());
  const collectorTestSeqRef = useRef(0);
  const collectorSyncSeqRef = useRef(0);

  useEffect(() => () => {
    collectorTestSeqRef.current += 1;
    collectorSyncSeqRef.current += 1;
  }, []);

  const commitCollectorConfig = useCallback((nextOrUpdater, { dirty = false } = {}) => {
    const prev = collectorConfigRef.current;
    const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
    collectorConfigRef.current = next;
    if (mountedRef.current) {
      setCollectorConfigState(next);
    }
    if (dirty) {
      markDirty?.();
    }
    return next;
  }, [markDirty, mountedRef]);

  const setCollectorConfig = useCallback((nextOrUpdater) => {
    commitCollectorConfig(nextOrUpdater, { dirty: true });
  }, [commitCollectorConfig]);

  const hydrateCollectorConfig = useCallback((loadedConfig, loadedStatus) => {
    if (loadedConfig) {
      commitCollectorConfig(loadedConfig, { dirty: false });
    }
    if (loadedStatus) {
      setCollectorStatus(loadedStatus);
    }
  }, [commitCollectorConfig]);

  const enqueueCollectorMutation = useCallback((task) => {
    const run = collectorSaveQueueRef.current.catch(() => undefined).then(task);
    collectorSaveQueueRef.current = run;
    return run;
  }, []);

  const handleCollectorEnabledChange = useCallback((enabled) => {
    if (!configsLoadedRef.current || !loadedSectionsRef.current.collector) return Promise.resolve();
    return enqueueCollectorMutation(async () => {
      const prev = collectorConfigRef.current;
      const updated = { ...prev, enabled };
      commitCollectorConfig(updated, { dirty: false });
      if (mountedRef.current) setCollectorTestResult(null);
      try {
        await invoke('update_collector_config', { config: updated });
        const status = await invoke('get_collector_upload_status').catch(() => null);
        if (mountedRef.current && status) {
          setCollectorStatus(status);
        }
      } catch (error) {
        console.error('save collector config failed:', error);
        commitCollectorConfig((current) => ({ ...current, enabled: prev.enabled }), { dirty: false });
        if (mountedRef.current) {
          setCollectorTestResult({
            success: false,
            message: t('error.updateFailed', { error: String(error) }),
          });
        }
      }
    });
  }, [commitCollectorConfig, configsLoadedRef, enqueueCollectorMutation, loadedSectionsRef, mountedRef, t]);

  const handleCollectorTest = useCallback(async () => {
    const reqSeq = ++collectorTestSeqRef.current;
    setCollectorTesting(true);
    setCollectorTestResult(null);
    try {
      await invoke('test_collector_connection', { config: collectorConfigRef.current });
      if (!mountedRef.current || reqSeq !== collectorTestSeqRef.current) return;
      setCollectorTestResult({ success: true, message: t('settings.collector.testSuccess') });
    } catch (error) {
      if (!mountedRef.current || reqSeq !== collectorTestSeqRef.current) return;
      setCollectorTestResult({ success: false, message: t('settings.collector.testFailed', { error }) });
    } finally {
      if (mountedRef.current && reqSeq === collectorTestSeqRef.current) {
        setCollectorTesting(false);
      }
    }
  }, [mountedRef, t]);

  const handleCollectorSync = useCallback(async () => {
    if (!configsLoadedRef.current || !loadedSectionsRef.current.collector) return;
    const reqSeq = ++collectorSyncSeqRef.current;
    setCollectorSyncing(true);
    setCollectorSyncResult(null);
    try {
      await enqueueCollectorMutation(async () => {
        await invoke('update_collector_config', { config: collectorConfigRef.current });
      });
      const result = await invoke('sync_collector_items');
      if (!mountedRef.current || reqSeq !== collectorSyncSeqRef.current) return;
      setCollectorStatus({
        today_uploaded: result.today_uploaded,
        pending: result.pending,
        last_sync_at: result.last_sync_at,
      });
      commitCollectorConfig((current) => ({
        ...current,
        last_sync_at: result.last_sync_at,
      }), { dirty: false });
      const separator = t('common.listSeparator');
      const failureReason = (result.failure_reasons || [])
        .slice(0, 3)
        .map(({ message, count }) => t('settings.collector.syncFailureReason', { message, count }))
        .join(separator);
      setCollectorSyncResult({
        success: result.failed === 0,
        message: `${t('settings.collector.syncSuccess', {
          uploaded: result.uploaded,
          failed: result.failed,
          pending: result.pending,
        })}${failureReason ? ` ${failureReason}` : ''}`,
      });
    } catch (error) {
      if (!mountedRef.current || reqSeq !== collectorSyncSeqRef.current) return;
      setCollectorSyncResult({
        success: false,
        message: t('settings.collector.syncFailed', { error }),
      });
    } finally {
      if (mountedRef.current && reqSeq === collectorSyncSeqRef.current) {
        setCollectorSyncing(false);
      }
    }
  }, [commitCollectorConfig, configsLoadedRef, enqueueCollectorMutation, loadedSectionsRef, mountedRef, t]);

  const saveCollectorConfig = useCallback(() => (
    enqueueCollectorMutation(async () => {
      const latest = collectorConfigRef.current;
      await invoke('update_collector_config', { config: latest });
    })
  ), [enqueueCollectorMutation]);

  return {
    collectorConfig,
    setCollectorConfig,
    collectorTesting,
    collectorTestResult,
    collectorStatus,
    collectorSyncing,
    collectorSyncResult,
    showCollectorToken,
    setShowCollectorToken,
    hydrateCollectorConfig,
    handleCollectorEnabledChange,
    handleCollectorTest,
    handleCollectorSync,
    saveCollectorConfig,
  };
}

export default useCollectorIntegrationSettings;
