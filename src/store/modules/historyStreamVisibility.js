import { HISTORY_STREAM_ENABLED_STORAGE_KEY } from '../../constants/storageKeys.js';
import { safeGetStorageItem, safeSetStorageItem } from '../../utils/safeStorage.js';

export const readHistoryStreamEnabled = () => {
  const raw = safeGetStorageItem(HISTORY_STREAM_ENABLED_STORAGE_KEY, null);
  return raw == null ? true : raw !== 'false';
};

export const persistHistoryStreamEnabled = (enabled) => {
  safeSetStorageItem(HISTORY_STREAM_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
};
