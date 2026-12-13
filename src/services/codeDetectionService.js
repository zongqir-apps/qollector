import { invoke } from '@tauri-apps/api/core';
import { detectLanguage, loadHighlightJS } from '../hooks/useCodeHighlight.js';

const MAX_CANDIDATES_PER_RUN = 12;
const CONCURRENCY_LIMIT = 3;
const MAX_NON_CODE_CACHE = 2000;
const inFlightDetectionIds = new Set();
const checkedNonCodeFingerprints = new Map();
let detectionCacheEpoch = 0;

export const buildDetectionFingerprint = (item) => (
  `${item?.updated_at ?? 0}:${typeof item?.content === 'string' ? item.content.length : 0}`
);

const rememberNonCodeFingerprint = (itemId, fingerprint) => {
  if (checkedNonCodeFingerprints.has(itemId)) {
    checkedNonCodeFingerprints.delete(itemId);
  } else if (checkedNonCodeFingerprints.size >= MAX_NON_CODE_CACHE) {
    const oldestKey = checkedNonCodeFingerprints.keys().next().value;
    if (oldestKey !== undefined) {
      checkedNonCodeFingerprints.delete(oldestKey);
    }
  }
  checkedNonCodeFingerprints.set(itemId, fingerprint);
};

export const isNonCodeFingerprintCached = (item) => {
  if (!item?.id) return false;
  return checkedNonCodeFingerprints.get(item.id) === buildDetectionFingerprint(item);
};

export const clearCodeDetectionCache = () => {
  detectionCacheEpoch += 1;
  checkedNonCodeFingerprints.clear();
  inFlightDetectionIds.clear();
};

const sortByUpdatedAtDesc = (a, b) => {
  const timeDiff = Number(b?.updated_at || 0) - Number(a?.updated_at || 0);
  if (timeDiff !== 0) return timeDiff;
  return String(b?.id || '').localeCompare(String(a?.id || ''));
};

export async function prewarmCodeLanguageDetection() {
  try {
    await loadHighlightJS();
  } catch {
    // Warmup is best-effort and should never block core flows.
  }
}

export async function detectAndUpdateCodeLanguage(items, updateItemInStore, deps = {}) {
  const detectFn = deps.detectLanguage || detectLanguage;
  const invokeFn = deps.invoke || invoke;

  const candidates = (Array.isArray(items) ? items : []).filter(
    (item) => (
      item
      && item.id
      && item.type_ === 'text'
      && !item.code_language
      && item.content
      && !inFlightDetectionIds.has(item.id)
      && !isNonCodeFingerprintCached(item)
    )
  );

  if (candidates.length === 0) return;

  const queue = candidates
    .sort(sortByUpdatedAtDesc)
    .slice(0, MAX_CANDIDATES_PER_RUN);

  const runEpoch = detectionCacheEpoch;
  const workerCount = Math.min(CONCURRENCY_LIMIT, queue.length);
  let index = 0;

  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      if (runEpoch !== detectionCacheEpoch) return;
      const currentIndex = index;
      index += 1;
      const item = queue[currentIndex];
      if (!item) return;
      if (inFlightDetectionIds.has(item.id)) continue;

      inFlightDetectionIds.add(item.id);
      const fingerprint = buildDetectionFingerprint(item);
      try {
        const language = await detectFn(item.content);
        if (runEpoch !== detectionCacheEpoch) return;
        if (language) {
          checkedNonCodeFingerprints.delete(item.id);
          // Use targeted column update so background syntax detection can NEVER overwrite
          // concurrent edits to tags, notes, favorites, pins, or content.
          await invokeFn('update_item_code_language', {
            id: item.id,
            codeLanguage: language,
          });
          if (runEpoch !== detectionCacheEpoch) return;
          updateItemInStore?.(item.id, language);
        } else {
          rememberNonCodeFingerprint(item.id, fingerprint);
        }
      } catch (error) {
        console.error('Code language detection failed:', error);
      } finally {
        inFlightDetectionIds.delete(item.id);
      }
    }
  });

  await Promise.all(workers);
}
