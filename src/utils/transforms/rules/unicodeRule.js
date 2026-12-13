import { Languages } from 'lucide-react';
import { TRANSFORM_CATEGORIES } from '../types.js';

const UNICODE_TOKEN_RE = /(\\*)\\u([0-9a-fA-F]{4})/g;

const isSafeDecodedCodeUnit = (codeUnit) => (
  codeUnit >= 0x20 || codeUnit === 0x09 || codeUnit === 0x0a || codeUnit === 0x0d
);

const decodeUnicodeEscapes = (text) => (
  text.replace(UNICODE_TOKEN_RE, (match, slashes, hex) => {
    // Only decode when preceded by an even number of backslashes (skip escaped `\\u4f60`).
    if (slashes.length % 2 === 1) {
      return match;
    }
    const codeUnit = parseInt(hex, 16);
    if (!Number.isFinite(codeUnit) || !isSafeDecodedCodeUnit(codeUnit)) {
      return match;
    }
    return `${slashes}${String.fromCharCode(codeUnit)}`;
  })
);

export const unicodeRule = {
  id: 'unicode_decode',
  category: TRANSFORM_CATEGORIES.DECODE,
  icon: Languages,
  labelKey: 'transforms.unicodeDecode',
  titleKey: 'transforms.unicodeDecodeTitle',
  priority: 10,
  previewable: true,

  match: (text) => {
    if (typeof text !== 'string' || text.length === 0) return false;
    return decodeUnicodeEscapes(text) !== text;
  },

  apply: (text) => {
    if (typeof text !== 'string') return '';
    try {
      return decodeUnicodeEscapes(text);
    } catch {
      return text;
    }
  },
};
