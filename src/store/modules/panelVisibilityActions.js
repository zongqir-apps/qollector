import { invoke } from '@tauri-apps/api/core';
import { persistHistoryStreamEnabled } from './historyStreamVisibility.js';

export const createPanelVisibilityActions = (set, get) => ({
  setWorkbenchPanelEnabled: (v) => {
    set({ workbenchPanelEnabled: Boolean(v) });
  },

  toggleWorkbenchPanel: async () => {
    const next = !get().workbenchPanelEnabled;
    get().setWorkbenchPanelEnabled(next);
    try {
      const generalConfig = await invoke('get_general_config');
      await invoke('update_general_config', {
        config: { ...generalConfig, workbench_panel_enabled: next },
      });
    } catch (error) {
      console.error('persist workbench panel visibility failed:', error);
    }
  },

  setHistoryStreamEnabled: (v, options = {}) => {
    const next = Boolean(v);
    const state = get();
    if (state.isMiniMode && !next) {
      return;
    }
    const updates = { historyStreamEnabled: next };
    if (!next && !state.workbenchPanelEnabled) {
      updates.workbenchPanelEnabled = true;
    }
    set(updates);
    if (options?.persist !== false) {
      persistHistoryStreamEnabled(next);
    }
  },

  toggleHistoryStream: () => {
    const state = get();
    if (state.isMiniMode) return;
    const visibleNow = state.historyStreamEnabled || !state.workbenchPanelEnabled;
    get().setHistoryStreamEnabled(!visibleNow);
  },
});
