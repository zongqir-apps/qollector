import { SlidersHorizontal } from 'lucide-react';
import { TRANSFORM_CATEGORIES } from '../types.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_QUERY_KEY_RE = /^[A-Za-z0-9_.\-[\]%]+$/;

const coerceQueryValue = (value) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) {
    const num = Number(value);
    if (value.includes('.')) {
      if (Number.isFinite(num) && value.length <= 15 && String(num) === value) {
        return num;
      }
    } else if (Number.isSafeInteger(num) && String(num) === value) {
      return num;
    }
  }
  return value;
};

/**
 * 解析 URL Query 参数并转换为格式化 JSON
 * @param {string} text
 * @returns {string|null}
 */
export function parseQueryToJson(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed || trimmed.includes('\n')) return null;
  let queryString = '';

  const qIndex = trimmed.indexOf('?');
  if (qIndex !== -1) {
    const beforeQuery = trimmed.slice(0, qIndex);
    if (/\s/.test(beforeQuery)) return null;
    queryString = trimmed.slice(qIndex + 1);
  } else if (trimmed.includes('&') && trimmed.includes('=')) {
    // Reject shell commands (`export A=1 && export B=2`) and JS/C expressions (`if (a === 1 && b === 2)`)
    if (/\s/.test(trimmed) || trimmed.includes('&&') || trimmed.includes('==')) {
      return null;
    }
    queryString = trimmed;
  } else {
    return null;
  }

  const hashIndex = queryString.indexOf('#');
  if (hashIndex !== -1) {
    queryString = queryString.slice(0, hashIndex);
  }
  if (!queryString.includes('=') || /\s/.test(queryString)) return null;

  try {
    const searchParams = new URLSearchParams(queryString);
    const result = Object.create(null);
    let count = 0;
    for (const [key, value] of searchParams.entries()) {
      if (!key || FORBIDDEN_KEYS.has(key)) continue;
      if (!VALID_QUERY_KEY_RE.test(key)) return null;
      count++;
      const parsedValue = coerceQueryValue(value);
      if (Object.prototype.hasOwnProperty.call(result, key)) {
        if (Array.isArray(result[key])) {
          result[key].push(parsedValue);
        } else {
          result[key] = [result[key], parsedValue];
        }
      } else {
        result[key] = parsedValue;
      }
    }
    return count >= 2 ? JSON.stringify(result, null, 2) : null;
  } catch {
    return null;
  }
}

export const urlParamsRule = {
  id: 'url_query_to_json',
  category: TRANSFORM_CATEGORIES.CONVERT,
  icon: SlidersHorizontal,
  labelKey: 'transforms.queryToJson',
  titleKey: 'transforms.queryToJsonTitle',
  priority: 55,
  previewable: false,

  match: (text) => {
    return parseQueryToJson(text) !== null;
  },

  apply: (text) => {
    const parsed = parseQueryToJson(text);
    return parsed !== null ? parsed : text;
  },
};
