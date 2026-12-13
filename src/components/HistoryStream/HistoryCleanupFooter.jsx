import { useMemo } from 'react';

function HistoryCleanupFooter({
  t,
  language,
  showFavoritesOnly,
  autoCleanupEnabled,
  cleanupMaxItems,
  cleanupMaxAgeDays,
  onOpenCleanupSettings,
}) {
  const shouldShowAutoCleanupStatus = !showFavoritesOnly || Boolean(autoCleanupEnabled);
  const shouldShowBottomHelper = showFavoritesOnly || shouldShowAutoCleanupStatus;

  const autoCleanupItemsLabel = useMemo(() => {
    const value = Number(cleanupMaxItems || 0);
    if (!Number.isFinite(value)) return `${cleanupMaxItems || 0}`;
    return value.toLocaleString(language || undefined);
  }, [cleanupMaxItems, language]);

  const autoCleanupSummary = useMemo(() => (
    autoCleanupEnabled
      ? t('history.autoCleanupNoticeEnabled', {
        days: cleanupMaxAgeDays,
        items: autoCleanupItemsLabel,
      })
      : t('history.autoCleanupNoticeDisabled')
  ), [autoCleanupEnabled, cleanupMaxAgeDays, autoCleanupItemsLabel, t]);

  if (!shouldShowBottomHelper) return null;

  return (
    <div
      className={`history-stream-helper-text ${shouldShowAutoCleanupStatus ? 'history-stream-helper-text-action' : ''} ${showFavoritesOnly && !shouldShowAutoCleanupStatus ? 'history-stream-helper-text--collection-only' : ''}`.trim()}
    >
      <div className="history-stream-helper-main">
        {showFavoritesOnly && (
          <div className="history-stream-helper-line history-stream-helper-line--collection">
            {t('collection.longTermStorageHint')}
          </div>
        )}
        {shouldShowAutoCleanupStatus && (
          <div className="history-stream-helper-line">{autoCleanupSummary}</div>
        )}
      </div>
      {shouldShowAutoCleanupStatus && (
        <button
          type="button"
          className="history-stream-helper-link"
          onClick={onOpenCleanupSettings}
        >
          {t('history.autoCleanupAdjust')}
        </button>
      )}
    </div>
  );
}

export default HistoryCleanupFooter;
