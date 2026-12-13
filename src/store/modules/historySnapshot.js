import { HISTORY_SNAPSHOT_STORAGE_KEY } from '../../constants/storageKeys.js';

/**
 * Legacy cleartext history snapshot storage was retired for security and main-thread performance.
 * Keep cleanup utility so older installations purge any stale localStorage payload.
 */
export const clearHistorySnapshot = () => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(HISTORY_SNAPSHOT_STORAGE_KEY);
  } catch (error) {
    console.warn('[HistorySnapshot] clear failed:', error);
  }
};
