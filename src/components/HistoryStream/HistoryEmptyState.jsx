function HistoryEmptyState({
  t,
  backendSearchError,
  onRetryHistorySearch,
  emptyDiagnostic,
  canAddFromSearch,
  addFromSearchButtonRef,
  addToHistoryFromSearchButtonRef,
  addFromSearchQuery,
  quickAddPending,
  quickAddMode,
  onAddToFavorites,
  onAddToHistory,
  onAddActionKeyDown,
  onStartQuickCapture,
  onReplayGuide,
  onResetAllFilters,
}) {
  if (backendSearchError) {
    return (
      <div className="empty empty-diagnostic error" role="status" aria-live="polite">
        <div className="empty-content state-panel state-panel--error panel-state-stack panel-state-stack--narrow">
          <div className="empty-title state-panel__title panel-state-title">{t('search.queryFailed')}</div>
          <div className="empty-detail state-panel__hint panel-state-text">{backendSearchError}</div>
          <button
            type="button"
            className="history-retry-btn state-retry-btn panel-state-action-btn"
            onClick={onRetryHistorySearch}
          >
            {t('search.retryLoad')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="empty empty-diagnostic" role="status" aria-live="polite">
      <div className="empty-content state-panel panel-state-stack panel-state-stack--narrow">
        <div className="empty-title state-panel__title panel-state-title">{emptyDiagnostic.title}</div>
        {emptyDiagnostic.description && (
          <div className="empty-detail state-panel__hint panel-state-text">{emptyDiagnostic.description}</div>
        )}
        {canAddFromSearch && (
          <div className="empty-actions-row panel-state-actions">
            <button
              ref={addFromSearchButtonRef}
              type="button"
              className="empty-action-btn panel-state-action-btn"
              onClick={onAddToFavorites}
              onKeyDown={onAddActionKeyDown}
              disabled={quickAddPending}
              aria-label={t('search.empty.addFromSearch', { query: addFromSearchQuery })}
            >
              {quickAddPending && quickAddMode === 'favorite'
                ? t('search.empty.addFromSearchPending')
                : t('search.empty.addFromSearch', { query: addFromSearchQuery })}
            </button>
            <button
              ref={addToHistoryFromSearchButtonRef}
              type="button"
              className="empty-action-btn ghost panel-state-action-btn panel-state-action-btn--ghost"
              onClick={onAddToHistory}
              onKeyDown={onAddActionKeyDown}
              disabled={quickAddPending}
              aria-label={t('search.empty.addToHistoryFromSearch')}
            >
              {quickAddPending && quickAddMode === 'history'
                ? t('search.empty.addToHistoryFromSearchPending')
                : t('search.empty.addToHistoryFromSearch')}
            </button>
          </div>
        )}
        {emptyDiagnostic.mode === 'first-use' && (
          <div className="empty-actions-row panel-state-actions">
            <button
              type="button"
              className="empty-action-btn panel-state-action-btn"
              onClick={onStartQuickCapture}
              aria-label={t('search.empty.startQuickCapture')}
            >
              {t('search.empty.startQuickCapture')}
            </button>
            <button
              type="button"
              className="empty-action-btn ghost panel-state-action-btn panel-state-action-btn--ghost"
              onClick={onReplayGuide}
              aria-label={t('search.empty.replayGuide')}
            >
              {t('search.empty.replayGuide')}
            </button>
          </div>
        )}
        {emptyDiagnostic.canReset && emptyDiagnostic.mode !== 'first-use' && (
          <button type="button" className="empty-action-btn panel-state-action-btn" onClick={onResetAllFilters}>
            {t('search.empty.clearAllFilters')}
          </button>
        )}
      </div>
    </div>
  );
}

export default HistoryEmptyState;
