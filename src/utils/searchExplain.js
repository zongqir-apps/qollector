import PinyinMatch from 'pinyin-match';
import { getTags } from './tagHelpers.js';

export const PINYIN_SCAN_CHAR_LIMIT = 240;
const ASCII_PINYIN_TERM_RE = /^[a-z]+$/;

const normalizeText = (value) => (typeof value === 'string' ? value : '');

export const isPinyinEligibleTerm = (term) => (
  typeof term === 'string'
  && term.length >= 2
  && ASCII_PINYIN_TERM_RE.test(term)
);

export const tokenizeSearchQuery = (query) => (
  normalizeText(query).toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0, 6)
);

export const findFirstMatch = (text, terms) => {
  const normalized = normalizeText(text);
  if (!normalized || !Array.isArray(terms) || terms.length === 0) return null;
  const normalizedLower = normalized.toLowerCase();
  let best = null;
  let pinyinSlice = null;

  for (let i = 0; i < terms.length; i += 1) {
    const term = terms[i];
    if (!term) continue;
    let index = normalizedLower.indexOf(term);
    let matchedLength = term.length;

    // Only invoke PinyinMatch for pure ASCII alphabetic terms (>= 2 chars) and cap
    // scanned characters to avoid multi-second main-thread stalls on 4KB+ Chinese texts.
    if (index < 0 && isPinyinEligibleTerm(term)) {
      if (pinyinSlice === null) {
        pinyinSlice = normalized.length > PINYIN_SCAN_CHAR_LIMIT
          ? normalized.slice(0, PINYIN_SCAN_CHAR_LIMIT)
          : normalized;
      }
      const pinyinResult = PinyinMatch.match(pinyinSlice, term);
      if (Array.isArray(pinyinResult) && pinyinResult.length >= 2) {
        index = pinyinResult[0];
        matchedLength = pinyinResult[1] - pinyinResult[0] + 1;
      }
    }

    if (index < 0) continue;
    if (!best || index < best.index) {
      best = { term: normalized.slice(index, index + matchedLength), index };
    }
  }
  return best;
};

const collapseWhitespace = (text) => normalizeText(text).replace(/\s+/g, ' ').trim();

const buildSnippet = (text, match, radius = 46) => {
  const rawText = collapseWhitespace(text);
  if (!rawText) return '';
  if (!match || typeof match.index !== 'number' || !match.term) {
    return rawText.slice(0, 120);
  }
  const start = Math.max(0, match.index - radius);
  const end = Math.min(rawText.length, match.index + match.term.length + radius);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < rawText.length ? '...' : '';
  return `${prefix}${rawText.slice(start, end)}${suffix}`;
};

const parseMetadataOnce = (metadata) => {
  if (!metadata) return null;
  if (typeof metadata === 'object') return metadata;
  if (typeof metadata !== 'string') return null;
  try {
    const parsed = JSON.parse(metadata);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
};

export const buildSearchExplain = (item, searchTerms, t) => {
  if (!item?.id || !Array.isArray(searchTerms) || searchTerms.length === 0) return null;

  const matchedSources = [];
  let snippet = '';
  let highlightTerm = searchTerms[0];

  const matchNormalized = (rawText) => {
    const collapsed = collapseWhitespace(rawText);
    if (!collapsed) return null;
    const match = findFirstMatch(collapsed, searchTerms);
    return match ? { collapsed, match } : null;
  };

  const assignSnippet = (collapsedText, match) => {
    if (snippet || !match) return;
    snippet = buildSnippet(collapsedText, match);
    highlightTerm = match.term;
  };

  const contentHit = matchNormalized(item.content);
  if (contentHit) {
    matchedSources.push('content');
    assignSnippet(contentHit.collapsed, contentHit.match);
  }

  const noteHit = matchNormalized(item.user_note);
  if (noteHit) {
    matchedSources.push('note');
    assignSnippet(noteHit.collapsed, noteHit.match);
  }

  const ocrHit = matchNormalized(item.ocr_text);
  if (ocrHit) {
    matchedSources.push('ocr');
    assignSnippet(ocrHit.collapsed, ocrHit.match);
  }

  const tags = getTags(item.tags);
  for (let i = 0; i < tags.length; i += 1) {
    const tagHit = matchNormalized(tags[i]);
    if (tagHit) {
      matchedSources.push('tag');
      assignSnippet(tagHit.collapsed, tagHit.match);
      break;
    }
  }

  // Parse item.metadata once per visible row instead of 3 separate JSON.parse calls.
  const parsedMeta = parseMetadataOnce(item.metadata);
  const rawSourceApp = typeof parsedMeta?.source_app === 'string'
    ? parsedMeta.source_app.trim().replace(/\.exe$/i, '')
    : '';
  const sourceHit = rawSourceApp && rawSourceApp.toLowerCase() !== 'unknown'
    ? matchNormalized(rawSourceApp)
    : null;
  if (sourceHit) {
    matchedSources.push('source');
    assignSnippet(sourceHit.collapsed, sourceHit.match);
  }

  const translate = typeof t === 'function' ? t : ((key) => key);
  const typeLabel = item.code_language
    ? translate('search.typeFilter.code')
    : translate(`search.typeFilter.${item.type_ || 'text'}`);
  const typeHit = matchNormalized(typeLabel);
  if (typeHit) {
    matchedSources.push('type');
    assignSnippet(typeHit.collapsed, typeHit.match);
  }

  const retrieval = parsedMeta?.ai_retrieval;
  if (retrieval && typeof retrieval === 'object') {
    const summary = typeof retrieval.summary === 'string' ? retrieval.summary.trim() : '';
    if (summary) {
      const summaryHit = matchNormalized(summary);
      if (summaryHit) {
        matchedSources.push('aiSummary');
        assignSnippet(summaryHit.collapsed, summaryHit.match);
      }
    }
    if (Array.isArray(retrieval.queries) && retrieval.queries.length > 0) {
      for (let i = 0; i < retrieval.queries.length; i += 1) {
        const queryHit = matchNormalized(retrieval.queries[i]);
        if (queryHit) {
          matchedSources.push('aiIntent');
          assignSnippet(queryHit.collapsed, queryHit.match);
          break;
        }
      }
    }
  }

  const windowTitle = typeof parsedMeta?.window_title === 'string' ? parsedMeta.window_title : '';
  if (windowTitle) {
    const winHit = matchNormalized(windowTitle);
    if (winHit) {
      matchedSources.push('windowTitle');
      assignSnippet(winHit.collapsed, winHit.match);
    }
  }

  if (matchedSources.length === 0) {
    matchedSources.push('content');
  }

  return {
    sources: matchedSources.slice(0, 4),
    snippet: snippet || buildSnippet(item.content || item.user_note || item.ocr_text, null),
    highlightTerm,
  };
};

/**
 * Bounded per-row lazy cache for `buildSearchExplain`.
 * Only computes explanations for rows actually mounted by the virtualizer while
 * preserving referential equality so `memo(HistoryVirtualRow)` stays effective.
 */
export const createSearchExplainCache = (maxEntries = 240) => {
  const cache = new Map();
  let activeKeyPrefix = '';

  return {
    getOrCompute(item, searchTerms, termsKey, t, language = '') {
      if (!item?.id || !termsKey || !Array.isArray(searchTerms) || searchTerms.length === 0) {
        return null;
      }
      const scopedPrefix = language ? `${language}:${termsKey}` : termsKey;
      if (activeKeyPrefix !== scopedPrefix) {
        cache.clear();
        activeKeyPrefix = scopedPrefix;
      }
      const cacheKey = `${item.id}:${item.updated_at ?? 0}`;
      if (cache.has(cacheKey)) {
        return cache.get(cacheKey);
      }
      const computed = buildSearchExplain(item, searchTerms, t);
      if (cache.size >= maxEntries) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined) {
          cache.delete(oldestKey);
        }
      }
      cache.set(cacheKey, computed);
      return computed;
    },
    clear() {
      cache.clear();
      activeKeyPrefix = '';
    },
    size() {
      return cache.size;
    },
  };
};
