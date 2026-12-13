import { invoke } from '@tauri-apps/api/core';
import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { createUpdaterProgressHandler } from '../../utils/updaterProgress';

let upToDateTimer = null;

export const createUpdaterActions = (set, get) => ({
  updateInfo: null, // { version, update }
  updateStatus: null, // null | 'checking' | 'downloading' | 'installing' | 'ready' | 'upToDate' | 'error'
  updateProgress: null, // null | number (0-100)
  updateError: '',

  checkForUpdate: async (options = {}) => {
    const silent = options?.silent === true;
    if (!silent) {
      set({ updateStatus: 'checking', updateError: '', updateProgress: null });
    } else {
      set({ updateError: '' });
    }
    try {
      const update = await check();
      if (update) {
        set({
          updateInfo: { version: update.version, update },
          updateStatus: null,
          updateError: '',
        });
        return update;
      }
      if (!silent) {
        set({
          updateInfo: null,
          updateStatus: 'upToDate',
          updateProgress: null,
          updateError: '',
        });
        if (upToDateTimer) clearTimeout(upToDateTimer);
        upToDateTimer = setTimeout(() => {
          upToDateTimer = null;
          set((state) => (state.updateStatus === 'upToDate' ? { updateStatus: null } : {}));
        }, 3000);
      }
      return null;
    } catch (error) {
      console.warn('[Updater] check failed:', error);
      if (!silent) {
        set({
          updateStatus: 'error',
          updateError: String(error),
        });
      }
      return null;
    }
  },

  downloadAndInstallUpdate: async (options = {}) => {
    const autoRelaunch = options?.autoRelaunch === true;
    set({ updateError: '', updateProgress: null });
    try {
      let targetUpdate = get().updateInfo?.update || null;
      if (!targetUpdate) {
        set({ updateStatus: 'checking' });
        targetUpdate = await check();
      }
      if (!targetUpdate) {
        set({ updateInfo: null, updateStatus: 'upToDate', updateProgress: null });
        return false;
      }
      set({
        updateInfo: { version: targetUpdate.version, update: targetUpdate },
        updateStatus: 'downloading',
      });
      await targetUpdate.downloadAndInstall(createUpdaterProgressHandler({
        onDownloadStart: ({ totalBytes }) => {
          set({
            updateStatus: 'downloading',
            updateProgress: totalBytes ? 0 : null,
          });
        },
        onDownloadProgress: ({ percent }) => {
          set({ updateProgress: percent });
        },
        onInstalling: () => {
          set({ updateStatus: 'installing' });
        },
      }));
      set({ updateStatus: 'ready', updateProgress: 100 });
      if (autoRelaunch) {
        await invoke('prepare_for_relaunch').catch(() => {});
        await relaunch();
      }
      return true;
    } catch (error) {
      console.error('[Updater] download failed:', error);
      set({
        updateStatus: 'error',
        updateError: String(error),
        updateProgress: null,
      });
      return false;
    }
  },

  relaunchAfterUpdate: async () => {
    await invoke('prepare_for_relaunch').catch(() => {});
    await relaunch();
  },
});
