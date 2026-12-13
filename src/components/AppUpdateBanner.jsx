import { useTranslation } from 'react-i18next';
import useAppStore from '../store/useAppStore';

function AppUpdateBanner() {
  const { t } = useTranslation();
  const updateInfo = useAppStore((s) => s.updateInfo);
  const updateStatus = useAppStore((s) => s.updateStatus);
  const updateProgress = useAppStore((s) => s.updateProgress);
  const updateError = useAppStore((s) => s.updateError);
  const downloadAndInstallUpdate = useAppStore((s) => s.downloadAndInstallUpdate);
  const relaunchAfterUpdate = useAppStore((s) => s.relaunchAfterUpdate);

  if (!updateInfo || updateStatus === 'upToDate') {
    return null;
  }

  return (
    <div className="app-update-bar" role="status" aria-live="polite">
      {updateStatus === 'downloading' && typeof updateProgress === 'number' ? (
        <span>{t('update.progress', { percent: Math.round(updateProgress) })}</span>
      ) : updateStatus === 'downloading' ? (
        <span>{t('update.downloading')}</span>
      ) : updateStatus === 'installing' ? (
        <span>{t('update.installing')}</span>
      ) : updateStatus === 'ready' ? (
        <button
          type="button"
          onClick={() => {
            void relaunchAfterUpdate();
          }}
          className="app-update-bar-btn"
        >
          {t('update.ready')}
        </button>
      ) : (
        <>
          <span>{t('update.available', { version: updateInfo.version })}</span>
          <button
            type="button"
            onClick={() => {
              void downloadAndInstallUpdate();
            }}
            className="app-update-bar-btn"
          >
            {t('update.downloadNow')}
          </button>
        </>
      )}
      {updateError && <span className="app-update-bar-error">{updateError}</span>}
    </div>
  );
}

export default AppUpdateBanner;
