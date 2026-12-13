import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import i18n from '../i18n';
import { applyAccentColor } from '../hooks/useTheme';
import {
  createBaseState,
  createDataLoadingActions,
  createEditModalActions,
  createFilterActions,
  createItemActions,
  createLoadConfigsAction,
  createNoteActions,
  createPanelActions,
  createPanelVisibilityActions,
  createRuntimeActions,
  createSelectionActions,
  createShareActions,
  createTagActions,
  createTimelineActions,
  createUiActions,
  SUPPORTS_AUTO_PASTE_ON_DOUBLE_CLICK,
  SUPPORTS_COPY_ON_SELECT,
  readCollectionRecentSearches,
  clearHistorySnapshot,
  readHistoryRecentSearches,
  readHistoryStreamEnabled,
  readSavedFilterViews,
} from './modules';

// Never hydrate cleartext clipboard history from localStorage before backend
// `has_lock_password` resolves; live items load immediately once unlocked.
const initialHistorySnapshot = [];
const initialHistoryRecentSearches = readHistoryRecentSearches();
const initialCollectionRecentSearches = readCollectionRecentSearches();
const initialSavedFilterViews = readSavedFilterViews();
const initialHistoryStreamEnabled = readHistoryStreamEnabled();

const useAppStore = create((set, get) => ({
  ...createBaseState({
    initialHistorySnapshot,
    historyRecentSearches: initialHistoryRecentSearches,
    collectionRecentSearches: initialCollectionRecentSearches,
    savedFilterViews: initialSavedFilterViews,
    historyStreamEnabled: initialHistoryStreamEnabled,
  }),
  ...createPanelActions(set, get),

  ...createTimelineActions(set, get),

  ...createPanelVisibilityActions(set, get),

  ...createDataLoadingActions(set, get),

  loadConfigs: createLoadConfigsAction({
    set,
    invoke,
    applyAccentColor,
    onLanguageSync: (lang) => {
      if (lang !== 'zh-CN' && lang !== 'en-US') return;
      if (i18n.language !== lang) {
        i18n.changeLanguage(lang);
      }
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem('language', lang);
        } catch {
          // Ignore storage failures.
        }
      }
    },
    clearHistorySnapshot,
    supportsAutoPasteOnDoubleClick: SUPPORTS_AUTO_PASTE_ON_DOUBLE_CLICK,
    supportsCopyOnSelect: SUPPORTS_COPY_ON_SELECT,
  }),

  ...createItemActions(set, get),

  ...createNoteActions(set, get),

  ...createTagActions(set, get),

  ...createSelectionActions(set, get),

  ...createFilterActions(set, get),

  ...createEditModalActions(set, get),

  ...createShareActions(set, get),

  ...createUiActions(set),
  ...createRuntimeActions(set, clearHistorySnapshot),
}));

export default useAppStore;
