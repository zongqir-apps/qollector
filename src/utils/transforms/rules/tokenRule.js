import { Key } from 'lucide-react';
import { TRANSFORM_CATEGORIES } from '../types.js';

const TOKEN_PREFIXES = ['sk-', 'ghp_', 'gho_', 'glpat-'];
const BEARER_PREFIX_RE = /^Bearer\s+/i;
const BASE64_HEX_BLOB_RE = /^[A-Za-z0-9_\-+/=\s\r\n]{24,}$/;

const looksLikeWrappedTokenBlob = (trimmed) => {
  if (!BASE64_HEX_BLOB_RE.test(trimmed)) return false;
  // Reject normal English prose / CLI commands containing multiple space-separated short words
  const spaceSeparatedWords = trimmed.split(/\s+/).filter(Boolean);
  if (spaceSeparatedWords.length > 2) {
    const shortWordCount = spaceSeparatedWords.filter((w) => /^[a-zA-Z-]{1,12}$/.test(w)).length;
    if (shortWordCount / spaceSeparatedWords.length >= 0.5) {
      return false;
    }
  }
  const compact = trimmed.replace(/[\s\r\n\t]/g, '');
  if (compact.length < 24) return false;
  // High-entropy token/hex/base64 must contain digits or mixed case/base64 symbols
  const hasDigits = /\d/.test(compact);
  const hasMixedCase = /[a-z]/.test(compact) && /[A-Z]/.test(compact);
  const hasTokenSymbol = /[+/=_]/.test(compact);
  return hasDigits || hasMixedCase || hasTokenSymbol;
};

export const tokenRule = {
  id: 'token_sanitize',
  category: TRANSFORM_CATEGORIES.CLEAN,
  icon: Key,
  labelKey: 'transforms.tokenSanitize',
  titleKey: 'transforms.tokenSanitizeTitle',
  priority: 40,
  previewable: false,

  match: (text) => {
    if (typeof text !== 'string') return false;
    const trimmed = text.trim();
    if (trimmed.length < 20 || trimmed.length > 4096) return false;

    // 必须存在需要清洗的杂质字符（换行符、制表符、多余空格或首尾空格）
    const hasImpurity = /[\r\n\t]|\s{2,}|^\s+|\s+$/.test(text);
    if (!hasImpurity) return false;

    if (BEARER_PREFIX_RE.test(trimmed)) {
      const rest = trimmed.replace(BEARER_PREFIX_RE, '').replace(/[\s\r\n\t]/g, '');
      return rest.length >= 12;
    }

    // 匹配常见 Token 关键词
    const hasKnownPrefix = TOKEN_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
    if (hasKnownPrefix) return true;

    // 或者是长高熵 Base64/Hex 密文块（排除普通命令与自然语言）
    return looksLikeWrappedTokenBlob(trimmed);
  },

  apply: (text) => {
    if (typeof text !== 'string') return '';
    const trimmed = text.trim();
    if (BEARER_PREFIX_RE.test(trimmed)) {
      const rest = trimmed.replace(BEARER_PREFIX_RE, '').replace(/[\s\r\n\t]/g, '');
      return `Bearer ${rest}`;
    }
    return trimmed.replace(/[\s\r\n\t]/g, '');
  },
};
