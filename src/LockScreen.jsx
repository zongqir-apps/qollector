import { useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Minus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import useAppStore from './store/useAppStore';
import useIsMounted from './components/hooks/useIsMounted';
import useModalLayer from './components/hooks/useModalLayer';
import './LockScreen.css';

function LockScreen({ onUnlock }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [showReset, setShowReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const passwordInputRef = useRef(null);
  const resetDialogRef = useRef(null);
  const mountedRef = useIsMounted();
  const resetRuntimeStateAfterDataReset = useAppStore((s) => s.resetRuntimeStateAfterDataReset);

  useModalLayer({
    isOpen: showReset,
    containerRef: resetDialogRef,
    onDismiss: () => setShowReset(false),
    canDismiss: !resetting,
    autoFocus: true,
    priority: 10,
  });

  const handleUnlock = async (e) => {
    e.preventDefault();
    if (!password || verifying) return;
    setVerifying(true);
    let unlocked = false;
    try {
      const ok = await invoke('verify_lock_password', { password });
      if (!mountedRef.current) return;
      if (ok) {
        unlocked = true;
        onUnlock();
      } else {
        setError(t('lock.wrongPassword'));
        setPassword('');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(String(err));
    } finally {
      if (mountedRef.current) {
        setVerifying(false);
        if (!unlocked) {
          requestAnimationFrame(() => {
            passwordInputRef.current?.focus();
          });
        }
      }
    }
  };

  const handleMinimizeWindow = () => {
    void getCurrentWindow().minimize().catch(() => {});
  };

  const handleCloseWindow = () => {
    void getCurrentWindow().close().catch(() => {});
  };

  const handleReset = async () => {
    if (resetting) return;
    setResetting(true);
    try {
      await invoke('reset_all_data');
      resetRuntimeStateAfterDataReset();
      onUnlock();
    } catch (err) {
      if (!mountedRef.current) return;
      setError(String(err));
      setResetting(false);
      setShowReset(false);
    }
  };

  return (
    <div className="lock-screen">
      <div className="lock-screen-window-bar" data-tauri-drag-region>
        <div className="lock-screen-window-controls" data-tauri-drag-region="false">
          <button
            type="button"
            className="lock-screen-window-btn"
            onClick={handleMinimizeWindow}
            title={t('titlebar.minimize')}
            aria-label={t('titlebar.minimize')}
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            className="lock-screen-window-btn close"
            onClick={handleCloseWindow}
            title={t('titlebar.close')}
            aria-label={t('titlebar.close')}
          >
            <X size={14} />
          </button>
        </div>
      </div>
      <div className="lock-screen-content">
        <div className="lock-screen-icon" aria-hidden="true">🔒</div>
        <h2 className="lock-screen-title">{t('lock.title')}</h2>
        <form className="lock-screen-form" onSubmit={handleUnlock}>
          <input
            ref={passwordInputRef}
            type="password"
            className={`lock-screen-input ${error ? 'error' : ''}`}
            placeholder={t('lock.placeholder')}
            aria-label={t('lock.placeholder')}
            value={password}
            onChange={(e) => { setPassword(e.target.value); setError(''); }}
            disabled={verifying}
            autoFocus
          />
          {error && <div className="lock-screen-error" role="alert">{error}</div>}
          <button type="submit" className="lock-screen-btn" disabled={!password || verifying}>
            {verifying ? '...' : t('lock.unlock')}
          </button>
        </form>
        <button type="button" className="lock-screen-forgot" onClick={() => setShowReset(true)} disabled={verifying}>
          {t('lock.forgot')}
        </button>
      </div>

      {showReset && (
        <div
          className="lock-reset-overlay"
          data-modal-overlay="true"
          onClick={() => !resetting && setShowReset(false)}
        >
          <div
            ref={resetDialogRef}
            className="lock-reset-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="lock-reset-title"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="lock-reset-title">{t('lock.resetTitle')}</h3>
            <p>{t('lock.resetDesc')}</p>
            <p className="lock-reset-warning">{t('lock.resetWarning')}</p>
            <div className="lock-reset-actions">
              <button type="button" onClick={() => setShowReset(false)} disabled={resetting}>{t('settings.cancel')}</button>
              <button type="button" className="danger-btn" onClick={handleReset} disabled={resetting}>
                {resetting ? '...' : t('lock.resetConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default LockScreen;
