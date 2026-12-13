import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../../store/useAppStore';
import { clearHistorySnapshot } from '../../store/modules/historySnapshot';
import { QUICK_NOTE_DRAFT_STORAGE_KEY } from '../../constants/storageKeys';
import { safeRemoveStorageItem } from '../../utils/safeStorage';
import useIsMounted from '../hooks/useIsMounted';

function DataSecuritySecuritySection({
  t,
  lockHasPassword,
  lockOldPassword,
  setLockOldPassword,
  lockNewPassword,
  setLockNewPassword,
  lockConfirmPassword,
  setLockConfirmPassword,
  lockError,
  setLockError,
  lockSuccess,
  setLockSuccess,
  setLockHasPassword,
}) {
  const setStoreHasPassword = useAppStore((s) => s.setHasPassword);
  const [lockSubmitting, setLockSubmitting] = useState(false);
  const mountedRef = useIsMounted();

  return (
    <div className="settings-content domain-section">
      <div className="domain-section-header">{t('settings.tabs.security')}</div>
      <small className="setting-hint-block">
        {lockHasPassword ? t('lock.statusEnabled') : t('lock.statusDisabled')}
      </small>

      {lockHasPassword && (
        <div className="setting-password-group with-margin">
          <input
            type="password"
            value={lockOldPassword}
            disabled={lockSubmitting}
            onChange={(e) => {
              setLockOldPassword(e.target.value);
              setLockError('');
              setLockSuccess('');
            }}
            placeholder={t('lock.oldPassword')}
            aria-label={t('lock.oldPassword')}
            className="setting-input"
          />
        </div>
      )}

      <div className="setting-password-group">
        <input
          type="password"
          value={lockNewPassword}
          disabled={lockSubmitting}
          onChange={(e) => {
            const val = e.target.value;
            setLockNewPassword(val);
            if (!val) setLockConfirmPassword('');
            setLockError('');
            setLockSuccess('');
          }}
          placeholder={lockHasPassword ? t('lock.newPassword') : t('lock.setPassword')}
          aria-label={lockHasPassword ? t('lock.newPassword') : t('lock.setPassword')}
          className="setting-input"
        />
        {lockNewPassword && (
          <input
            type="password"
            value={lockConfirmPassword}
            disabled={lockSubmitting}
            onChange={(e) => {
              setLockConfirmPassword(e.target.value);
              setLockError('');
              setLockSuccess('');
            }}
            placeholder={t('lock.confirmPassword')}
            aria-label={t('lock.confirmPassword')}
            className="setting-input"
          />
        )}
      </div>

      {lockError && <small className="setting-status error" role="alert">{lockError}</small>}
      {lockSuccess && <small className="setting-status success" role="status">{lockSuccess}</small>}

      <div className="setting-btn-row">
        <button
          type="button"
          className="test-btn"
          onClick={async () => {
            if (lockSubmitting) return;
            setLockError('');
            setLockSuccess('');
            if (lockHasPassword && !lockOldPassword) {
              setLockError(t('lock.needOldPassword'));
              return;
            }
            if (lockNewPassword) {
              if (lockNewPassword !== lockConfirmPassword) {
                setLockError(t('lock.mismatch'));
                return;
              }
              setLockSubmitting(true);
              try {
                await invoke('set_lock_password', { oldPassword: lockOldPassword, newPassword: lockNewPassword });
                setStoreHasPassword(true);
                clearHistorySnapshot();
                safeRemoveStorageItem(QUICK_NOTE_DRAFT_STORAGE_KEY);
                if (!mountedRef.current) return;
                setLockSuccess(t('lock.setSuccess'));
                setLockHasPassword(true);
                setLockOldPassword('');
                setLockNewPassword('');
                setLockConfirmPassword('');
              } catch (err) {
                if (mountedRef.current) {
                  setLockError(String(err));
                }
              } finally {
                if (mountedRef.current) {
                  setLockSubmitting(false);
                }
              }
            }
          }}
          disabled={lockSubmitting || !lockNewPassword || !lockConfirmPassword || (lockHasPassword && !lockOldPassword)}
        >
          {lockHasPassword ? t('lock.changePassword') : t('lock.enableLock')}
        </button>
        {lockHasPassword && (
          <button
            type="button"
            className="test-btn danger"
            disabled={lockSubmitting || !lockOldPassword}
            onClick={async () => {
              if (lockSubmitting) return;
              setLockError('');
              setLockSuccess('');
              if (!lockOldPassword) {
                setLockError(t('lock.needOldPassword'));
                return;
              }
              setLockSubmitting(true);
              try {
                await invoke('set_lock_password', { oldPassword: lockOldPassword, newPassword: '' });
                setStoreHasPassword(false);
                if (!mountedRef.current) return;
                setLockSuccess(t('lock.removeSuccess'));
                setLockHasPassword(false);
                setLockOldPassword('');
                setLockNewPassword('');
                setLockConfirmPassword('');
              } catch (err) {
                if (mountedRef.current) {
                  setLockError(String(err));
                }
              } finally {
                if (mountedRef.current) {
                  setLockSubmitting(false);
                }
              }
            }}
          >
            {t('lock.removeLock')}
          </button>
        )}
      </div>
    </div>
  );
}

export default DataSecuritySecuritySection;
