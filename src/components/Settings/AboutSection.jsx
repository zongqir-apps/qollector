import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ClipboardList } from 'lucide-react';
import useIsMounted from '../hooks/useIsMounted';
import './AboutSection.css';

function AboutSection({
  t,
  appVersion,
  aboutUpdateVersion,
  aboutUpdateRef,
  aboutUpdateStatus,
  aboutDownloadPercent,
  aboutUpdateError,
  onCheckUpdate,
  onDownloadAndRestart,
  onRelaunchAfterUpdate,
}) {
  const [contactCopied, setContactCopied] = useState(false);
  const copyTimerRef = useRef(null);
  const mountedRef = useIsMounted();

  useEffect(() => () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const handleOpenWebsite = () => {
    void invoke('open_url', { url: 'https://qollect.zongqir.com/' }).catch((err) => {
      console.warn('[About] Failed to open website:', err);
    });
  };

  const handleCopyContactEmail = async () => {
    try {
      await invoke('copy_plain_text', { text: 'hi@zongqir.com' });
      if (!mountedRef.current) return;
      setContactCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setContactCopied(false);
        copyTimerRef.current = null;
      }, 1600);
    } catch (err) {
      console.warn('[About] Failed to copy contact email:', err);
    }
  };

  return (
    <div className="settings-section">
      <div className="about-section-body">
        <div className="about-section-icon" aria-hidden="true">
          <ClipboardList size={28} strokeWidth={1.8} />
        </div>
        <div className="about-section-name">Qollect</div>
        <div className="about-section-slogan">{t('app.slogan')}</div>
        {appVersion && <div className="about-section-version">v{appVersion}</div>}
        <button
          type="button"
          onClick={handleOpenWebsite}
          className="about-section-link"
        >
          {t('settings.about.website')}: qollect.zongqir.com
        </button>
        <button
          type="button"
          onClick={handleCopyContactEmail}
          className="about-section-link"
        >
          {contactCopied
            ? `${t('item.copied')}: hi@zongqir.com`
            : `${t('settings.about.contact')}: hi@zongqir.com`}
        </button>
        <div className="about-section-beta">{t('settings.general.betaBadge')}</div>

        {aboutUpdateVersion && aboutUpdateRef && !aboutUpdateStatus && (
          <div className="about-update-stack">
            <span className="about-update-available">
              {t('update.available', { version: aboutUpdateVersion })}
            </span>
            <span className="about-update-hint">
              {t('update.manualDownloadHint')}
            </span>
            <button
              type="button"
              onClick={onDownloadAndRestart}
              className="save-btn about-update-action-btn"
            >
              {t('update.downloadNow')}
            </button>
          </div>
        )}

        {!aboutUpdateVersion && !aboutUpdateStatus && (
          <button type="button" onClick={onCheckUpdate} className="save-btn about-update-action-btn">
            {t('update.checkNow')}
          </button>
        )}

        {aboutUpdateStatus === 'checking' && (
          <span className="about-update-muted">{t('update.checking')}</span>
        )}
        {aboutUpdateStatus === 'downloading' && (
          <span className="about-update-muted">
            {typeof aboutDownloadPercent === 'number'
              ? t('update.progress', { percent: Math.round(aboutDownloadPercent) })
              : t('update.downloading')}
          </span>
        )}
        {aboutUpdateStatus === 'installing' && (
          <span className="about-update-muted">{t('update.installing')}</span>
        )}
        {aboutUpdateStatus === 'ready' && (
          <button
            type="button"
            onClick={onRelaunchAfterUpdate}
            className="save-btn about-update-action-btn"
          >
            {t('update.ready')}
          </button>
        )}
        {aboutUpdateStatus === 'upToDate' && (
          <span className="about-update-up-to-date">{t('update.upToDate')}</span>
        )}
        {aboutUpdateStatus === 'error' && (
          <div className="about-update-stack about-update-stack-error">
            <span className="about-update-error" role="alert">
              {t('update.failed', { error: aboutUpdateError })}
            </span>
            <button type="button" onClick={onCheckUpdate} className="save-btn about-update-retry-btn">
              {t('update.checkNow')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default AboutSection;
