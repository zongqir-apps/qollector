import { useRef } from 'react';
import { X } from 'lucide-react';
import useClickOutsideDismiss from '../hooks/useClickOutsideDismiss';

function SettingsSearchHeader({
  t,
  onClose,
  closeDisabled = false,
  settingsSearchQuery,
  settingsSearchDropdownOpen,
  setSettingsSearchDropdownOpen,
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
  const searchWrapRef = useRef(null);
  const dropdownVisible = Boolean(settingsSearchDropdownOpen && settingsSearchQuery.trim());

  useClickOutsideDismiss({
    isOpen: dropdownVisible,
    wrapperRef: searchWrapRef,
    onDismiss: () => setSettingsSearchDropdownOpen?.(false),
  });

  const activeOptionId = dropdownVisible && settingsSearchResults[settingsSearchActiveIndex]
    ? `settings-search-option-${settingsSearchResults[settingsSearchActiveIndex].id}`
    : undefined;

  return (
    <div className="settings-header">
      <div className="settings-header-top">
        <h2>{t('settings.title')}</h2>
        <button
          type="button"
          onClick={onClose}
          disabled={closeDisabled}
          className="close-btn"
          aria-label={t('settings.close')}
        >
          <X size={20} />
        </button>
      </div>
      <div className="settings-search-row">
        <div className="settings-search-input-wrap" ref={searchWrapRef}>
          <input
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={dropdownVisible}
            aria-controls="settings-search-listbox"
            aria-activedescendant={activeOptionId}
            value={settingsSearchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            onFocus={onSearchFocus}
            onKeyDown={onSearchKeyDown}
            placeholder={t('settings.search.placeholder')}
            aria-label={t('settings.search.placeholder')}
            className="setting-input settings-search-input"
          />
          {dropdownVisible && (
            <div id="settings-search-listbox" className="settings-search-dropdown" role="listbox">
              {settingsSearchResults.length > 0 ? (
                settingsSearchResults.map((entry, index) => {
                  const active = index === settingsSearchActiveIndex;
                  return (
                    <button
                      key={entry.id}
                      id={`settings-search-option-${entry.id}`}
                      type="button"
                      role="option"
                      aria-selected={active}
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
        <div className="settings-search-meta" role="status" aria-live="polite">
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
