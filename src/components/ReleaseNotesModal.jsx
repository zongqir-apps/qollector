import { useCallback, useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from 'react-i18next';
import useAppStore from '../store/useAppStore';
import useEscapeDismiss from './hooks/useEscapeDismiss';

const RELEASE_NOTES_SEEN_VERSION_KEY = 'qollect-release-notes-seen-version';
const RELEASE_NOTES_FALLBACK_URL = 'https://qollect.zongqir.com/changelog';

const normalizeVersion = (version) => String(version || '').trim().replace(/^v/i, '');

const getReleaseNotesLocale = (language) => (
  String(language || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
);

const getReleaseNotesForVersion = (releaseNotesData, version) => {
  const normalizedVersion = normalizeVersion(version);
  if (!normalizedVersion) return null;
  const releaseList = Array.isArray(releaseNotesData?.releases) ? releaseNotesData.releases : [];
  return releaseList.find((entry) => normalizeVersion(entry?.version) === normalizedVersion) || null;
};

function ReleaseNotesModal() {
  const { t, i18n } = useTranslation();
  const isLocked = useAppStore((s) => s.isLocked);
  const [releaseNotesModal, setReleaseNotesModal] = useState(null);

  const dismissReleaseNotesModal = useCallback((version) => {
    const normalizedVersion = normalizeVersion(version);
    if (normalizedVersion) {
      try {
        localStorage.setItem(RELEASE_NOTES_SEEN_VERSION_KEY, normalizedVersion);
      } catch (error) {
        console.warn('[ReleaseNotes] failed to persist seen version:', error);
      }
    }
    setReleaseNotesModal(null);
  }, []);

  const openReleaseNotesChangelog = useCallback(async (url) => {
    if (!url) return;
    try {
      await invoke('open_url', { url });
    } catch (error) {
      console.warn('[ReleaseNotes] failed to open changelog url:', error);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const resolveCurrentVersionNotes = async () => {
      try {
        const currentVersion = normalizeVersion(await getVersion());
        if (!currentVersion) return;

        let seenVersion = '';
        try {
          seenVersion = normalizeVersion(localStorage.getItem(RELEASE_NOTES_SEEN_VERSION_KEY) || '');
        } catch (error) {
          console.warn('[ReleaseNotes] failed to read seen version:', error);
        }
        if (seenVersion === currentVersion) return;

        const { default: releaseNotesData } = await import('../data/release-notes.json');
        if (cancelled) return;

        const locale = getReleaseNotesLocale(i18n.language);
        const releaseEntry = getReleaseNotesForVersion(releaseNotesData, currentVersion);
        const fallbackSummary = i18n.t('update.releaseNotes.fallbackSummary', { version: currentVersion });

        if (!releaseEntry) {
          if (!cancelled) {
            setReleaseNotesModal({
              version: currentVersion,
              summary: fallbackSummary,
              highlights: [],
              changelogUrl: releaseNotesData?.changelogUrl || RELEASE_NOTES_FALLBACK_URL,
            });
          }
          return;
        }

        const localizedSummary = releaseEntry.summary?.[locale]
          || releaseEntry.summary?.['en-US']
          || releaseEntry.summary?.['zh-CN']
          || fallbackSummary;
        const localizedHighlights = releaseEntry.highlights?.[locale]
          || releaseEntry.highlights?.['en-US']
          || releaseEntry.highlights?.['zh-CN']
          || [];

        if (!cancelled) {
          setReleaseNotesModal({
            version: currentVersion,
            summary: localizedSummary,
            highlights: Array.isArray(localizedHighlights)
              ? localizedHighlights.filter((item) => typeof item === 'string' && item.trim().length > 0)
              : [],
            changelogUrl: releaseEntry.changelogUrl || releaseNotesData?.changelogUrl || RELEASE_NOTES_FALLBACK_URL,
          });
        }
      } catch (error) {
        console.warn('[ReleaseNotes] failed to resolve notes:', error);
      }
    };

    resolveCurrentVersionNotes();

    return () => {
      cancelled = true;
    };
  }, [i18n, i18n.language]);

  useEscapeDismiss(
    Boolean(!isLocked && releaseNotesModal),
    () => dismissReleaseNotesModal(releaseNotesModal?.version),
    { allowInModal: true },
  );

  if (isLocked || !releaseNotesModal) {
    return null;
  }

  return (
    <div
      className="release-notes-overlay"
      data-modal-overlay="true"
      onClick={() => dismissReleaseNotesModal(releaseNotesModal.version)}
    >
      <div
        className="release-notes-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="release-notes-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="release-notes-header">
          <h3 id="release-notes-title">
            {t('update.releaseNotes.title', { version: releaseNotesModal.version })}
          </h3>
          <button
            type="button"
            className="release-notes-close"
            onClick={() => dismissReleaseNotesModal(releaseNotesModal.version)}
            aria-label={t('common.close')}
          >
            ×
          </button>
        </div>
        <div className="release-notes-body">
          {releaseNotesModal.summary && (
            <p className="release-notes-summary">{releaseNotesModal.summary}</p>
          )}
          {Array.isArray(releaseNotesModal.highlights) && releaseNotesModal.highlights.length > 0 ? (
            <ul className="release-notes-list">
              {releaseNotesModal.highlights.map((item, index) => (
                <li key={`${index}-${item}`}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="release-notes-empty">{t('update.releaseNotes.empty')}</p>
          )}
        </div>
        <div className="release-notes-actions">
          <button
            type="button"
            className="release-notes-btn secondary"
            onClick={() => openReleaseNotesChangelog(releaseNotesModal.changelogUrl)}
          >
            {t('update.releaseNotes.viewFull')}
          </button>
          <button
            type="button"
            className="release-notes-btn primary"
            onClick={() => dismissReleaseNotesModal(releaseNotesModal.version)}
          >
            {t('update.releaseNotes.gotIt')}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ReleaseNotesModal;
