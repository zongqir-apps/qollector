import { useCallback, useEffect, useRef, useState } from 'react';
import useAppStore from '../../../../store/useAppStore';
import {
  testEmailRelayConnection,
  updateEmailRelayConfig,
} from '../../../../services/emailRelayService';

export const MASKED_EMAIL_PASSWORD = '••••••••';

const maskEmailConfigForStore = (cfg) => (
  cfg && cfg.password
    ? { ...cfg, password: MASKED_EMAIL_PASSWORD }
    : cfg
);

const DEFAULT_EMAIL_RELAY_CONFIG = {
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
};

function useEmailRelayIntegrationSettings({
  onConfigChange,
  mountedRef,
  configsLoadedRef,
  loadedSectionsRef,
  setCollapsedSections,
  markDirty,
}) {
  const [emailRelayConfig, setEmailRelayConfigState] = useState(DEFAULT_EMAIL_RELAY_CONFIG);
  const emailRelayConfigRef = useRef(DEFAULT_EMAIL_RELAY_CONFIG);
  const [emailRelayTesting, setEmailRelayTesting] = useState(false);
  const [emailRelayTestResult, setEmailRelayTestResult] = useState(null);
  const [showEmailPassword, setShowEmailPassword] = useState(false);

  const emailSaveQueueRef = useRef(Promise.resolve());
  const emailTestSeqRef = useRef(0);

  useEffect(() => () => {
    emailTestSeqRef.current += 1;
  }, []);

  const commitEmailConfig = useCallback((nextOrUpdater, { dirty = false } = {}) => {
    const prev = emailRelayConfigRef.current;
    const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
    emailRelayConfigRef.current = next;
    if (mountedRef.current) {
      setEmailRelayConfigState(next);
    }
    if (dirty) {
      markDirty?.();
    }
    return next;
  }, [markDirty, mountedRef]);

  const setEmailRelayConfig = useCallback((nextOrUpdater) => {
    commitEmailConfig(nextOrUpdater, { dirty: true });
  }, [commitEmailConfig]);

  const hydrateEmailRelayConfig = useCallback((loadedEmail) => {
    if (!loadedEmail) return;
    commitEmailConfig({
      ...DEFAULT_EMAIL_RELAY_CONFIG,
      ...loadedEmail,
    }, { dirty: false });
  }, [commitEmailConfig]);

  const enqueueEmailMutation = useCallback((task) => {
    const run = emailSaveQueueRef.current.catch(() => undefined).then(task);
    emailSaveQueueRef.current = run;
    return run;
  }, []);

  const handleEmailRelayEnabledChange = useCallback((enabled) => {
    if (!configsLoadedRef.current || !loadedSectionsRef.current.emailRelay) return Promise.resolve();
    return enqueueEmailMutation(async () => {
      const prev = emailRelayConfigRef.current;
      const updated = { ...prev, enabled };
      commitEmailConfig(updated, { dirty: false });
      if (mountedRef.current) setEmailRelayTestResult(null);
      if (enabled) {
        setCollapsedSections?.((sections) => ({ ...sections, emailRelay: false }));
        if (!String(updated.smtp_host || '').trim() || !String(updated.from_address || '').trim()) {
          markDirty?.();
          return;
        }
      }
      try {
        await updateEmailRelayConfig(updated);
        const masked = maskEmailConfigForStore(updated);
        commitEmailConfig(masked, { dirty: false });
        useAppStore.getState().setEmailRelayConfig(masked);
        onConfigChange?.();
      } catch (err) {
        console.error('Failed to update email relay config', err);
        commitEmailConfig((current) => ({ ...current, enabled: prev.enabled }), { dirty: false });
        if (mountedRef.current) {
          setEmailRelayTestResult({ success: false, message: String(err) });
        }
      }
    });
  }, [commitEmailConfig, configsLoadedRef, enqueueEmailMutation, loadedSectionsRef, markDirty, mountedRef, onConfigChange, setCollapsedSections]);

  const handleEmailRelayTest = useCallback(async () => {
    const reqSeq = ++emailTestSeqRef.current;
    setEmailRelayTesting(true);
    setEmailRelayTestResult(null);
    try {
      const current = emailRelayConfigRef.current;
      const res = await testEmailRelayConnection(current, current.from_address || null);
      if (!mountedRef.current || reqSeq !== emailTestSeqRef.current) return;
      setEmailRelayTestResult({ success: true, message: res });
    } catch (err) {
      if (!mountedRef.current || reqSeq !== emailTestSeqRef.current) return;
      setEmailRelayTestResult({ success: false, message: String(err) });
    } finally {
      if (mountedRef.current && reqSeq === emailTestSeqRef.current) {
        setEmailRelayTesting(false);
      }
    }
  }, [mountedRef]);

  const saveEmailRelayConfig = useCallback(() => (
    enqueueEmailMutation(async () => {
      const latest = emailRelayConfigRef.current;
      await updateEmailRelayConfig(latest);
      const masked = maskEmailConfigForStore(latest);
      commitEmailConfig(masked, { dirty: false });
      useAppStore.getState().setEmailRelayConfig(masked);
    })
  ), [commitEmailConfig, enqueueEmailMutation]);

  return {
    emailRelayConfig,
    setEmailRelayConfig,
    emailRelayTesting,
    emailRelayTestResult,
    showEmailPassword,
    setShowEmailPassword,
    hydrateEmailRelayConfig,
    handleEmailRelayEnabledChange,
    handleEmailRelayTest,
    saveEmailRelayConfig,
  };
}

export default useEmailRelayIntegrationSettings;
