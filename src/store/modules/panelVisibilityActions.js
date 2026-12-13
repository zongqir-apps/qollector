import { invoke } from '@tauri-apps/api/core';
import { persistHistoryStreamEnabled } from './historyStreamVisibility.js';

export const createPanelVisibilityActions = (set, get) => ({
  setRightPanelEnabled: (v) => {
    set({ rightPanelEnabled: Boolean(v) });
  },

  toggleRightPanel: async () => {
    const next = !get().rightPanelEnabled;
    get().setRightPanelEnabled(next);
    try {
      const generalConfig = await invoke('get_general_config');
      await invoke('update_general_config', {
        // Legacy compatibility: Rust GeneralConfig persists this flag as `workbench_panel_enabled`.
        config: { ...generalConfig, workbench_panel_enabled: next },
      });
    } catch (error) {
      console.error('persist right panel visibility failed:', error);
    }
  },

  setHistoryStreamEnabled: (v, options = {}) => {
    const next = Boolean(v);
    const state = get();
    if (state.isMiniMode && !next) {
      return;
    }
    const updates = { historyStreamEnabled: next };
    if (!next && !state.rightPanelEnabled) {
      updates.rightPanelEnabled = true;
    }
    set(updates);
    if (options?.persist !== false) {
      persistHistoryStreamEnabled(next);
    }
  },

  toggleHistoryStream: () => {
    const state = get();
    if (state.isMiniMode) return;
    const visibleNow = state.historyStreamEnabled || !state.rightPanelEnabled;
    get().setHistoryStreamEnabled(!visibleNow);
  },
});
