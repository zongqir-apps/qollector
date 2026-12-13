import { ShieldCheck } from 'lucide-react';
import { TRANSFORM_CATEGORIES } from '../types.js';

/**
 * 诊断并解码 JWT Token
 * @param {string} text
 * @param {string} [language]
 * @returns {string|null}
 */
export function safeJwtDecode(text, language = 'zh-CN') {
  if (typeof text !== 'string') return null;
  const isZh = typeof language !== 'string' || language.toLowerCase().startsWith('zh');
  const locale = isZh ? 'zh-CN' : 'en-US';
  const trimmed = text.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1]) || !/^[A-Za-z0-9_-]+$/.test(parts[2])) {
    return null;
  }

  const decodeB64Url = (str) => {
    let standard = str.replace(/-/g, '+').replace(/_/g, '/');
    while (standard.length % 4 !== 0) standard += '=';
    if (typeof atob === 'function') {
      const binary = atob(standard);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    if (typeof globalThis.Buffer !== 'undefined') {
      return globalThis.Buffer.from(standard, 'base64').toString('utf8');
    }
    throw new Error('Base64 decoder unavailable');
  };

  try {
    const headerStr = decodeB64Url(parts[0]);
    const payloadStr = decodeB64Url(parts[1]);
    const header = JSON.parse(headerStr);
    const payload = JSON.parse(payloadStr);

    if (
      typeof header !== 'object'
      || typeof payload !== 'object'
      || header === null
      || payload === null
      || Array.isArray(header)
      || Array.isArray(payload)
    ) {
      return null;
    }

    const toEpochSeconds = (ts) => (ts > 1e11 ? Math.floor(ts / 1000) : ts);
    const formatTimestamp = (ts) => {
      if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return null;
      const d = new Date(toEpochSeconds(ts) * 1000);
      if (Number.isNaN(d.getTime())) return null;
      return d.toLocaleString(locale, { hour12: false });
    };

    const meta = {};
    const nowSec = Math.floor(Date.now() / 1000);

    if (typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
      const expSec = toEpochSeconds(payload.exp);
      const expDate = formatTimestamp(payload.exp);
      const isExpired = expSec < nowSec;
      const diffSec = Math.abs(expSec - nowSec);
      const diffMin = Math.max(1, Math.round(diffSec / 60));
      const diffHours = (diffSec / 3600).toFixed(1);
      const useHours = diffMin > 120;
      meta.expires_at = expDate;
      if (isZh) {
        const span = useHours ? `${diffHours}小时` : `${diffMin}分钟`;
        meta.status = isExpired
          ? `EXPIRED (已过期 ${span}前)`
          : `VALID (剩余约 ${span})`;
      } else {
        const span = useHours ? `${diffHours}h` : `${diffMin}m`;
        meta.status = isExpired
          ? `EXPIRED (${span} ago)`
          : `VALID (${span} remaining)`;
      }
    }

    if (typeof payload.iat === 'number' && Number.isFinite(payload.iat) && payload.iat > 0) {
      meta.issued_at = formatTimestamp(payload.iat);
    }

    const result = {
      ...(Object.keys(meta).length > 0 ? { _meta: meta } : {}),
      header,
      payload,
    };
    return JSON.stringify(result, null, 2);
  } catch {
    return null;
  }
}

export const jwtRule = {
  id: 'jwt_decode',
  category: TRANSFORM_CATEGORIES.CONVERT,
  icon: ShieldCheck,
  labelKey: 'transforms.jwtDecode',
  titleKey: 'transforms.jwtDecodeTitle',
  priority: 48,
  previewable: false,

  match: (text) => {
    return safeJwtDecode(text) !== null;
  },

  apply: (text, meta) => {
    const decoded = safeJwtDecode(text, meta?.language);
    return decoded !== null ? decoded : text;
  },
};
