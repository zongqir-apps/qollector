/**
 * Safe browser localStorage helpers with SSR/sandbox/quota resilience.
 */

export function safeGetStorageItem(key, fallback = null) {
  if (typeof localStorage === 'undefined' || !key) return fallback;
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

export function safeSetStorageItem(key, value) {
  if (typeof localStorage === 'undefined' || !key) return false;
  try {
    localStorage.setItem(key, String(value));
    return true;
  } catch {
    return false;
  }
}

export function safeRemoveStorageItem(key) {
  if (typeof localStorage === 'undefined' || !key) return false;
  try {
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function safeRemoveStorageKeys(keys = []) {
  if (!Array.isArray(keys)) return;
  keys.forEach((key) => {
    safeRemoveStorageItem(key);
  });
}

export function safeReadStorageJson(key, fallback = null) {
  const raw = safeGetStorageItem(key, null);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function safeWriteStorageJson(key, value) {
  try {
    return safeSetStorageItem(key, JSON.stringify(value));
  } catch {
    return false;
  }
}
