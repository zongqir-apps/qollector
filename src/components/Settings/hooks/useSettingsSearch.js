import { useCallback, useEffect, useMemo, useState } from 'react';

export const SETTINGS_SEARCH_ANCHOR = {
  general: 'general-main',
  shortcuts: 'shortcuts-main',
  integrationsCore: 'integrations-core',
  integrationsShare: 'integrations-share',
  data: 'data-security-data',
  security: 'data-security-security',
  about: 'about-main',
};

const normalizeSearchText = (value) => (
  String(value || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
);

export default function useSettingsSearch({ t, activeTab, setActiveTab, settingsPanelsRef }) {
  const [settingsSearchQuery, setSettingsSearchQuery] = useState('');
  const [pendingSearchTarget, setPendingSearchTarget] = useState(null);
  const [settingsSearchDropdownOpen, setSettingsSearchDropdownOpen] = useState(false);
  const [rawActiveIndex, setRawActiveIndex] = useState(0);

  const settingsSearchEntries = useMemo(() => {
    const entries = [
      {
        id: 'general',
        tab: 'general',
        tabLabel: t('settings.tabs.general'),
        anchor: SETTINGS_SEARCH_ANCHOR.general,
        title: t('settings.tabs.general'),
        keywords: [
          t('settings.general.language'),
          t('settings.general.theme'),
          t('settings.general.accentColor'),
          t('settings.general.startupDefaultView'),
          t('settings.general.calmPresetTitle'),
          t('settings.general.autoPaste'),
          t('settings.general.copyOnSelect'),
          t('settings.general.copyOnSelectDoubleClick'),
          t('settings.general.copyOnSelectSmartReplace'),
          t('settings.general.copyOnSelectKeyFallback'),
          t('settings.general.copyQollectSourceItems'),
          t('settings.general.filterNoiseDigits'),
          t('settings.general.ignoreSensitiveClipboard'),
          t('settings.general.collapseDuplicateItems'),
          t('settings.general.autostart'),
          t('settings.general.startTour'),
        ],
      },
      {
        id: 'shortcuts',
        tab: 'shortcuts',
        tabLabel: t('settings.tabs.shortcuts'),
        anchor: SETTINGS_SEARCH_ANCHOR.shortcuts,
        title: t('settings.tabs.shortcuts'),
        keywords: [
          t('settings.shortcuts.toggleWindow'),
          t('settings.shortcuts.tagQuickAdd'),
        ],
      },
      {
        id: 'integrations-core',
        tab: 'integrations',
        tabLabel: t('settings.general.featureModules'),
        anchor: SETTINGS_SEARCH_ANCHOR.integrationsCore,
        title: t('settings.general.featureModules'),
        keywords: [
          t('settings.tabs.ai'),
          t('settings.tabs.ocr'),
          t('settings.tabs.mcp'),
          t('settings.general.enableAI'),
          t('settings.ai.autoTranslate.title'),
          t('settings.ocr.autoOcr'),
          t('settings.general.enableMCP'),
          t('settings.general.inputCapture'),
          t('settings.general.chatContextCapture'),
          t('settings.general.textChunkSplitter'),
          t('settings.collector.title'),
          t('settings.collector.endpoint'),
          t('settings.emailRelay.title'),
          t('settings.emailRelay.smtpHost'),
          t('settings.ai.provider'),
          t('settings.ai.model'),
          t('settings.ocr.provider'),
          t('settings.mcp.port'),
        ],
      },
      {
        id: 'integrations-share',
        tab: 'integrations',
        tabLabel: t('settings.tabs.share'),
        anchor: SETTINGS_SEARCH_ANCHOR.integrationsShare,
        title: t('settings.tabs.share'),
        keywords: [
          t('settings.share.e2eeTitle'),
          t('settings.share.relayUrlLabel'),
          t('settings.share.testConnection'),
        ],
      },
      {
        id: 'data',
        tab: 'dataSecurity',
        tabLabel: t('settings.tabs.data'),
        anchor: SETTINGS_SEARCH_ANCHOR.data,
        title: t('settings.tabs.data'),
        keywords: [
          t('settings.general.autoCleanup'),
          t('settings.general.cleanupMaxItems'),
          t('settings.general.cleanupMaxAgeDays'),
          t('export.title'),
          t('export.export'),
          t('export.import'),
          t('export.clearData'),
          t('diagnostics.title'),
          t('diagnostics.copyReport'),
          t('diagnostics.viewCrashLog'),
          t('diagnostics.viewRuntimeLog'),
        ],
      },
      {
        id: 'security',
        tab: 'dataSecurity',
        tabLabel: t('settings.tabs.security'),
        anchor: SETTINGS_SEARCH_ANCHOR.security,
        title: t('settings.tabs.security'),
        keywords: [
          t('lock.settingsTitle'),
          t('lock.enableLock'),
          t('lock.removeLock'),
          t('lock.changePassword'),
        ],
      },
      {
        id: 'about',
        tab: 'about',
        tabLabel: t('settings.tabs.about'),
        anchor: SETTINGS_SEARCH_ANCHOR.about,
        title: t('settings.tabs.about'),
        keywords: [
          t('settings.about.website'),
        ],
      },
    ];

    return entries.map((entry) => {
      const allTerms = [entry.title, ...(entry.keywords || [])]
        .filter(Boolean)
        .map(normalizeSearchText)
        .filter(Boolean);
      return {
        ...entry,
        allTerms,
        searchText: allTerms.join(' '),
      };
    });
  }, [t]);

  const settingsSearchResults = useMemo(() => {
    const query = normalizeSearchText(settingsSearchQuery);
    if (!query) return [];
    const tokens = query.split(' ').filter(Boolean);

    return settingsSearchEntries
      .map((entry) => {
        const matchedAllTokens = tokens.every((token) => entry.searchText.includes(token));
        if (!matchedAllTokens) return null;
        const titleText = normalizeSearchText(entry.title);

        let score = 0;
        if (titleText === query) score += 120;
        else if (titleText.startsWith(query)) score += 90;
        else if (titleText.includes(query)) score += 70;

        for (const term of entry.allTerms) {
          if (term === query) score += 60;
          else if (term.startsWith(query)) score += 35;
          else if (term.includes(query)) score += 18;
        }
        score += Math.min(tokens.length, 4) * 5;

        return { ...entry, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
  }, [settingsSearchEntries, settingsSearchQuery]);

  const settingsSearchActiveIndex = (
    settingsSearchResults.length > 0 && rawActiveIndex < settingsSearchResults.length
      ? rawActiveIndex
      : 0
  );

  const selectedSettingsSearchResult = settingsSearchResults[settingsSearchActiveIndex]
    || settingsSearchResults[0]
    || null;

  const navigateToSettingsSearchResult = useCallback((entry) => {
    if (!entry) return;
    setPendingSearchTarget(entry);
    setSettingsSearchDropdownOpen(false);
    if (activeTab !== entry.tab) {
      setActiveTab(entry.tab);
    }
  }, [activeTab, setActiveTab]);

  const handleSettingsSearchSubmit = useCallback(() => {
    if (!selectedSettingsSearchResult) return;
    navigateToSettingsSearchResult(selectedSettingsSearchResult);
  }, [navigateToSettingsSearchResult, selectedSettingsSearchResult]);

  const handleSettingsSearchChange = useCallback((value) => {
    setSettingsSearchQuery(value);
    setRawActiveIndex(0);
    setSettingsSearchDropdownOpen(Boolean(String(value || '').trim()));
  }, []);

  const handleSettingsSearchFocus = useCallback(() => {
    if (settingsSearchQuery.trim()) {
      setSettingsSearchDropdownOpen(true);
    }
  }, [settingsSearchQuery]);

  const handleSettingsSearchKeyDown = useCallback((event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!settingsSearchDropdownOpen) {
        setSettingsSearchDropdownOpen(true);
      }
      if (settingsSearchResults.length > 0) {
        setRawActiveIndex((prev) => {
          const current = prev < settingsSearchResults.length ? prev : 0;
          return current + 1 >= settingsSearchResults.length ? 0 : current + 1;
        });
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (settingsSearchResults.length > 0) {
        setRawActiveIndex((prev) => {
          const current = prev < settingsSearchResults.length ? prev : 0;
          return current - 1 < 0 ? settingsSearchResults.length - 1 : current - 1;
        });
      }
      return;
    }
    if (event.key === 'Escape') {
      setSettingsSearchDropdownOpen(false);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSettingsSearchSubmit();
    }
  }, [handleSettingsSearchSubmit, settingsSearchDropdownOpen, settingsSearchResults.length]);

  useEffect(() => {
    if (!pendingSearchTarget) return undefined;

    let cancelled = false;
    let attempts = 0;
    const maxAttempts = 10;

    const tryScroll = () => {
      if (cancelled) return;
      attempts += 1;

      const container = settingsPanelsRef.current;
      const selector = `[data-settings-anchor="${pendingSearchTarget.anchor}"]`;
      const target = container?.querySelector(selector);

      if (!target) {
        if (attempts < maxAttempts) {
          requestAnimationFrame(tryScroll);
        } else {
          setPendingSearchTarget(null);
        }
        return;
      }

      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      target.classList.remove('settings-search-hit');
      void target.offsetWidth;
      target.classList.add('settings-search-hit');
      setPendingSearchTarget(null);
    };

    requestAnimationFrame(tryScroll);
    return () => {
      cancelled = true;
    };
  }, [activeTab, pendingSearchTarget, settingsPanelsRef]);

  return {
    settingsSearchQuery,
    settingsSearchDropdownOpen,
    setSettingsSearchDropdownOpen,
    settingsSearchActiveIndex,
    setSettingsSearchActiveIndex: setRawActiveIndex,
    settingsSearchResults,
    selectedSettingsSearchResult,
    navigateToSettingsSearchResult,
    handleSettingsSearchSubmit,
    handleSettingsSearchChange,
    handleSettingsSearchFocus,
    handleSettingsSearchKeyDown,
  };
}
