import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import i18n from '../i18n';
import { applyAccentColor } from '../hooks/useTheme';
import { safeSetStorageItem } from '../utils/safeStorage';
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
  createUiActions,
  createUpdaterActions,
  SUPPORTS_AUTO_PASTE_ON_DOUBLE_CLICK,
  readCollectionRecentSearches,
  clearHistorySnapshot,
  readHistoryRecentSearches,
  readHistoryStreamEnabled,
} from './modules';

// Purge any legacy cleartext clipboard snapshot left in localStorage by older versions.
clearHistorySnapshot();

const initialHistoryRecentSearches = readHistoryRecentSearches();
const initialCollectionRecentSearches = readCollectionRecentSearches();
const initialHistoryStreamEnabled = readHistoryStreamEnabled();

const useAppStore = create((set, get) => ({
  ...createBaseState({
    historyRecentSearches: initialHistoryRecentSearches,
    collectionRecentSearches: initialCollectionRecentSearches,
    historyStreamEnabled: initialHistoryStreamEnabled,
  }),
  ...createPanelActions(set, get),
  ...createPanelVisibilityActions(set, get),
  ...createDataLoadingActions(set, get),

  loadConfigs: createLoadConfigsAction({
    set,
    get,
    invoke,
    applyAccentColor,
    onLanguageSync: (lang) => {
      if (lang !== 'zh-CN' && lang !== 'en-US') return;
      if (i18n.language !== lang) {
        i18n.changeLanguage(lang);
      }
      safeSetStorageItem('language', lang);
    },
    clearHistorySnapshot,
    supportsAutoPasteOnDoubleClick: SUPPORTS_AUTO_PASTE_ON_DOUBLE_CLICK,
  }),

  ...createItemActions(set, get),
  ...createNoteActions(set, get),
  ...createTagActions(set, get),
  ...createSelectionActions(set, get),
  ...createFilterActions(set, get),
  ...createEditModalActions(set, get),
  ...createShareActions(set, get),
  ...createUpdaterActions(set, get),
  ...createUiActions(set, get),
  ...createRuntimeActions(set, clearHistorySnapshot, get),
}));

export default useAppStore;
