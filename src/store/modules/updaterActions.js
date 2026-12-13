import { invoke } from '@tauri-apps/api/core';
import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { createUpdaterProgressHandler } from '../../utils/updaterProgress.js';

const ACTIVE_INSTALL_STATUSES = new Set(['downloading', 'installing', 'ready']);

export const createUpdaterActions = (set, get) => {
  let upToDateTimer = null;
  let updaterCheckSeq = 0;
  let installInFlight = false;
  let relaunchInFlight = false;

  const clearUpToDateTimer = () => {
    if (upToDateTimer != null) {
      clearTimeout(upToDateTimer);
      upToDateTimer = null;
    }
  };

  const scheduleUpToDateReset = () => {
    clearUpToDateTimer();
    upToDateTimer = setTimeout(() => {
      upToDateTimer = null;
      set((state) => (state.updateStatus === 'upToDate' ? { updateStatus: null } : {}));
    }, 3000);
  };

  return {
    updateInfo: null, // { version, update }
    updateStatus: null, // null | 'checking' | 'downloading' | 'installing' | 'ready' | 'upToDate' | 'error'
    updateProgress: null, // null | number (0-100)
    updateError: '',
    updateBannerDismissedVersion: null,

    dismissUpdateBanner: () => {
      const version = get().updateInfo?.version || null;
      set({ updateBannerDismissedVersion: version });
    },

    checkForUpdate: async (options = {}) => {
      const silent = options?.silent === true;
      const currentStatus = get().updateStatus;
      if (installInFlight || ACTIVE_INSTALL_STATUSES.has(currentStatus)) {
        return get().updateInfo?.update || null;
      }
      const reqSeq = ++updaterCheckSeq;
      clearUpToDateTimer();
      if (!silent) {
        set({ updateStatus: 'checking', updateError: '', updateProgress: null });
      }
      try {
        const update = await check();
        if (reqSeq !== updaterCheckSeq || installInFlight || ACTIVE_INSTALL_STATUSES.has(get().updateStatus)) {
          return update || null;
        }
        if (update) {
          set((state) => ({
            updateInfo: { version: update.version, update },
            updateStatus: null,
            updateError: '',
            updateBannerDismissedVersion: state.updateBannerDismissedVersion === update.version
              ? state.updateBannerDismissedVersion
              : null,
          }));
          return update;
        }
        if (!silent) {
          set({
            updateInfo: null,
            updateStatus: 'upToDate',
            updateProgress: null,
            updateError: '',
          });
          scheduleUpToDateReset();
        } else {
          // Clear stale updateInfo if silent re-check confirms already up to date.
          set((state) => (state.updateInfo ? { updateInfo: null } : {}));
        }
        return null;
      } catch (error) {
        console.warn('[Updater] check failed:', error);
        if (reqSeq !== updaterCheckSeq || installInFlight || ACTIVE_INSTALL_STATUSES.has(get().updateStatus)) {
          return null;
        }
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
      const currentStatus = get().updateStatus;
      if (installInFlight || ACTIVE_INSTALL_STATUSES.has(currentStatus)) {
        return false;
      }
      installInFlight = true;
      const autoRelaunch = options?.autoRelaunch === true;
      const reqSeq = ++updaterCheckSeq;
      clearUpToDateTimer();
      set({ updateError: '', updateProgress: null, updateBannerDismissedVersion: null });
      try {
        let targetUpdate = get().updateInfo?.update || null;
        if (!targetUpdate) {
          set({ updateStatus: 'checking' });
          targetUpdate = await check();
          if (reqSeq !== updaterCheckSeq) {
            return false;
          }
        }
        if (!targetUpdate) {
          set({ updateInfo: null, updateStatus: 'upToDate', updateProgress: null });
          scheduleUpToDateReset();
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
          await get().relaunchAfterUpdate();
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
      } finally {
        installInFlight = false;
      }
    },

    relaunchAfterUpdate: async () => {
      if (relaunchInFlight) return false;
      relaunchInFlight = true;
      try {
        await invoke('prepare_for_relaunch').catch(() => {});
        await relaunch();
        return true;
      } catch (error) {
        console.error('[Updater] relaunch failed:', error);
        // Keep updateStatus === 'ready' so the Restart button remains actionable after a transient error.
        set({
          updateError: String(error),
        });
        return false;
      } finally {
        relaunchInFlight = false;
      }
    },
  };
};
