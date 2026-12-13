import { getFileList, getFileName } from '../../../utils/formatters.js';

const EMPTY_COMPARE_ITEMS = [];

/**
 * O(1) itemsById-first lookup with lazy fallback only for missing IDs.
 */
export const selectItemsByIds = (state, ids) => {
  if (!Array.isArray(ids) || ids.length === 0) return EMPTY_COMPARE_ITEMS;
  const indexedItems = state.itemsById instanceof Map ? state.itemsById : null;

  const missingIds = [];
  if (indexedItems) {
    for (const id of ids) {
      if (!indexedItems.has(id)) {
        missingIds.push(id);
      }
    }
  } else {
    missingIds.push(...ids);
  }

  let fallbackById = null;
  if (missingIds.length > 0) {
    const missingSet = new Set(missingIds);
    fallbackById = new Map();
    if (Array.isArray(state.items)) {
      for (const item of state.items) {
        if (item?.id && missingSet.has(item.id)) {
          fallbackById.set(item.id, item);
          if (fallbackById.size === missingSet.size) break;
        }
      }
    }
    if (fallbackById.size < missingSet.size && Array.isArray(state.compareSourceItems)) {
      for (const item of state.compareSourceItems) {
        if (item?.id && missingSet.has(item.id) && !fallbackById.has(item.id)) {
          fallbackById.set(item.id, item);
          if (fallbackById.size === missingSet.size) break;
        }
      }
    }
  }

  return ids
    .map((id) => (indexedItems?.get(id) ?? fallbackById?.get(id) ?? null))
    .filter(Boolean);
};

export const getComparableText = (item) => {
  if (!item) return '';
  if (item.type_ === 'image') return item.ocr_text || '';
  return item.content || '';
};

export const normalizeInlineText = (value) => (
  String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
);

export const truncateText = (value, limit = 64) => {
  const normalized = normalizeInlineText(value);
  if (normalized.length <= limit) return normalized;
  return `${normalized.slice(0, limit)}...`;
};

export const buildCandidatePreview = (item, t) => {
  if (!item) return t('item.unknown');
  if (item.type_ === 'file') {
    const fileNames = getFileList(item.content).map((path) => getFileName(path)).filter(Boolean);
    if (fileNames.length === 0) return t('search.typeFilter.file');
    return truncateText(fileNames.join(' · '), 80);
  }
  if (item.type_ === 'image') {
    const text = item.ocr_text || '';
    return text ? truncateText(text, 80) : t('search.typeFilter.image');
  }
  return truncateText(item.content || '', 80);
};

export const buildDiffSegments = (leftRaw, rightRaw) => {
  const left = typeof leftRaw === 'string' ? leftRaw : '';
  const right = typeof rightRaw === 'string' ? rightRaw : '';

  let prefixLen = 0;
  while (
    prefixLen < left.length
    && prefixLen < right.length
    && left[prefixLen] === right[prefixLen]
  ) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  while (
    suffixLen < (left.length - prefixLen)
    && suffixLen < (right.length - prefixLen)
    && left[left.length - 1 - suffixLen] === right[right.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const leftMiddleEnd = left.length - suffixLen;
  const rightMiddleEnd = right.length - suffixLen;
  const leftChanged = left.slice(prefixLen, leftMiddleEnd);
  const rightChanged = right.slice(prefixLen, rightMiddleEnd);

  return {
    hasDiff: left !== right,
    changedChars: Math.max(leftChanged.length, rightChanged.length),
    left: {
      prefix: left.slice(0, prefixLen),
      changed: leftChanged,
      suffix: left.slice(leftMiddleEnd),
    },
    right: {
      prefix: right.slice(0, prefixLen),
      changed: rightChanged,
      suffix: right.slice(rightMiddleEnd),
    },
  };
};
