import { HISTORY_SNAPSHOT_STORAGE_KEY } from '../../constants/storageKeys.js';
import { safeRemoveStorageItem } from '../../utils/safeStorage.js';

/**
 * Legacy cleartext history snapshot storage was retired for security and main-thread performance.
 * Keep cleanup utility so older installations purge any stale localStorage payload.
 */
export const clearHistorySnapshot = () => {
  safeRemoveStorageItem(HISTORY_SNAPSHOT_STORAGE_KEY);
};
