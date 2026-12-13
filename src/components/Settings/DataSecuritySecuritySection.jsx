import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useAppStore from '../../store/useAppStore';
import { clearHistorySnapshot } from '../../store/modules/historySnapshot';
import { QUICK_NOTE_DRAFT_STORAGE_KEY } from '../../constants/storageKeys';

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
            onChange={(e) => {
              setLockOldPassword(e.target.value);
              setLockError('');
              setLockSuccess('');
            }}
            placeholder={t('lock.oldPassword')}
            className="setting-input"
          />
        </div>
      )}

      <div className="setting-password-group">
        <input
          type="password"
          value={lockNewPassword}
          onChange={(e) => {
            setLockNewPassword(e.target.value);
            setLockError('');
            setLockSuccess('');
          }}
          placeholder={lockHasPassword ? t('lock.newPassword') : t('lock.setPassword')}
          className="setting-input"
        />
        {lockNewPassword && (
          <input
            type="password"
            value={lockConfirmPassword}
            onChange={(e) => {
              setLockConfirmPassword(e.target.value);
              setLockError('');
              setLockSuccess('');
            }}
            placeholder={t('lock.confirmPassword')}
            className="setting-input"
          />
        )}
      </div>

      {lockError && <small className="setting-status error">{lockError}</small>}
      {lockSuccess && <small className="setting-status success">{lockSuccess}</small>}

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
                try {
                  localStorage.removeItem(QUICK_NOTE_DRAFT_STORAGE_KEY);
                } catch {
                  // Ignore storage failures.
                }
                setLockSuccess(t('lock.setSuccess'));
                setLockHasPassword(true);
                setLockOldPassword('');
                setLockNewPassword('');
                setLockConfirmPassword('');
              } catch (err) {
                setLockError(String(err));
              } finally {
                setLockSubmitting(false);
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
                setLockSuccess(t('lock.removeSuccess'));
                setLockHasPassword(false);
                setLockOldPassword('');
                setLockNewPassword('');
                setLockConfirmPassword('');
              } catch (err) {
                setLockError(String(err));
              } finally {
                setLockSubmitting(false);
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
