function SettingsTabNav({
  t,
  activeTab,
  onOpenGeneral,
  onOpenShortcuts,
  onOpenIntegrations,
  onOpenDataSecurity,
  onOpenAbout,
}) {
  return (
    <div className="settings-tabs" role="tablist" aria-label={t('settings.title')}>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'general'}
        className={`tab-btn ${activeTab === 'general' ? 'active' : ''}`}
        onClick={onOpenGeneral}
      >
        {t('settings.tabs.general')}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'shortcuts'}
        className={`tab-btn ${activeTab === 'shortcuts' ? 'active' : ''}`}
        onClick={onOpenShortcuts}
      >
        {t('settings.tabs.shortcuts')}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'integrations'}
        className={`tab-btn ${activeTab === 'integrations' ? 'active' : ''}`}
        onClick={onOpenIntegrations}
      >
        {t('settings.general.featureModules')}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'dataSecurity'}
        className={`tab-btn ${activeTab === 'dataSecurity' ? 'active' : ''}`}
        onClick={onOpenDataSecurity}
      >
        {`${t('settings.tabs.data')} / ${t('settings.tabs.security')}`}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'about'}
        className={`tab-btn ${activeTab === 'about' ? 'active' : ''}`}
        onClick={onOpenAbout}
      >
        {t('settings.tabs.about')}
      </button>
    </div>
  );
}

export default SettingsTabNav;
