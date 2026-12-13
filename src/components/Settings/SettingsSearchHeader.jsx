import { X } from 'lucide-react';

function SettingsSearchHeader({
  t,
  onClose,
  settingsSearchQuery,
  settingsSearchDropdownOpen,
  settingsSearchActiveIndex,
  setSettingsSearchActiveIndex,
  settingsSearchResults,
  selectedSettingsSearchResult,
  onSearchChange,
  onSearchFocus,
  onSearchKeyDown,
  onSearchSubmit,
  onNavigateResult,
}) {
  return (
    <div className="settings-header">
      <div className="settings-header-top">
        <h2>{t('settings.title')}</h2>
        <button type="button" onClick={onClose} className="close-btn" aria-label={t('settings.close')}>
          <X size={20} />
        </button>
      </div>
      <div className="settings-search-row">
        <div className="settings-search-input-wrap">
          <input
            type="text"
            value={settingsSearchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            onFocus={onSearchFocus}
            onKeyDown={onSearchKeyDown}
            placeholder={t('settings.search.placeholder')}
            aria-label={t('settings.search.placeholder')}
            className="setting-input settings-search-input"
          />
          {settingsSearchDropdownOpen && settingsSearchQuery.trim() && (
            <div className="settings-search-dropdown" role="listbox">
              {settingsSearchResults.length > 0 ? (
                settingsSearchResults.map((entry, index) => {
                  const active = index === settingsSearchActiveIndex;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className={`settings-search-option ${active ? 'active' : ''}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setSettingsSearchActiveIndex(index)}
                      onClick={() => onNavigateResult(entry)}
                    >
                      <span className="settings-search-option-title">{entry.title}</span>
                      <span className="settings-search-option-tab">{entry.tabLabel}</span>
                    </button>
                  );
                })
              ) : (
                <div className="settings-search-empty">{t('settings.search.noResult')}</div>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          className="test-btn secondary settings-search-jump-btn"
          onClick={onSearchSubmit}
          disabled={!settingsSearchQuery.trim() || settingsSearchResults.length === 0}
        >
          {t('settings.search.jump')}
        </button>
      </div>
      {settingsSearchQuery.trim() && (
        <div className="settings-search-meta">
          {settingsSearchResults.length > 0
            ? t('settings.search.resultHint', {
              count: settingsSearchResults.length,
              target: selectedSettingsSearchResult?.title || settingsSearchResults[0].title,
            })
            : t('settings.search.noResult')}
        </div>
      )}
    </div>
  );
}

export default SettingsSearchHeader;
