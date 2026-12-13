/**
 * 格式化和内容处理工具函数
 */

import { find as findLinks, registerCustomProtocol } from 'linkifyjs';

registerCustomProtocol('ws');
registerCustomProtocol('wss');

const normalizeLocale = (language) => {
  if (typeof language !== 'string' || !language.trim()) return undefined;
  return language.trim().replace(/_/g, '-');
};

const rtfCache = new Map();

const getRelativeTimeFormatter = (language) => {
  const locale = normalizeLocale(language) || '__default__';
  if (rtfCache.has(locale)) return rtfCache.get(locale);
  let formatter = null;
  try {
    formatter = new Intl.RelativeTimeFormat(locale === '__default__' ? undefined : locale, { numeric: 'auto' });
  } catch {
    try {
      formatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
    } catch {
      formatter = null;
    }
  }
  if (rtfCache.size > 16) rtfCache.clear();
  rtfCache.set(locale, formatter);
  return formatter;
};

const formatDateLocalized = (date, language, options) => {
  const locale = normalizeLocale(language);
  try {
    return date.toLocaleString(locale, options);
  } catch {
    return date.toLocaleString(undefined, options);
  }
};

export const formatDate = (timestamp, language) => {
  const numericTs = Number(timestamp);
  if (!Number.isFinite(numericTs)) return '';
  const date = new Date(numericTs * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const isCurrentYear = date.getFullYear() === now.getFullYear();

  if (isCurrentYear) {
    // 本年：MM-DD HH:mm
    return formatDateLocalized(date, language, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  // 非本年：YYYY-MM-DD HH:mm
  return formatDateLocalized(date, language, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const formatHistoryCardTime = (
  timestamp,
  language,
  nowMs = Date.now(),
  justNowLabel = null,
) => {
  const createdMs = Number(timestamp) * 1000;
  if (!Number.isFinite(createdMs)) return formatDate(timestamp, language);

  const diffMs = nowMs - createdMs;
  if (diffMs < 0 || diffMs >= DAY_MS) {
    return formatDate(timestamp, language);
  }

  const rtf = getRelativeTimeFormatter(language);
  if (!rtf) return formatDate(timestamp, language);
  if (diffMs < MINUTE_MS) {
    if (typeof justNowLabel === 'string' && justNowLabel.trim()) {
      return justNowLabel;
    }
    return rtf.format(0, 'second');
  }
  if (diffMs < HOUR_MS) {
    return rtf.format(-Math.floor(diffMs / MINUTE_MS), 'minute');
  }
  return rtf.format(-Math.floor(diffMs / HOUR_MS), 'hour');
};

/**
 * 根据时间戳计算时间线颜色
 * 越新的条目颜色越鲜明，越旧的越淡
 */
export const getTimelineColor = (timestamp) => {
  const now = Date.now();
  const created = timestamp * 1000;
  const diffMinutes = (now - created) / (1000 * 60);

  if (diffMinutes < 2) return '#007aff';       // 蓝色 - 刚刚
  if (diffMinutes < 15) return '#5856d6';      // 紫色 - 几分钟前
  if (diffMinutes < 60) return '#5ac8fa';      // 青色 - 一小时内
  if (diffMinutes < 360) return '#34c759';     // 绿色 - 几小时内
  if (diffMinutes < 1440) return '#ff9500';    // 橙色 - 一天内
  if (diffMinutes < 4320) return '#ff3b30';    // 红色 - 几天内
  return '#8e8e93';                             // 灰色 - 更早
};

export const RENDER_TRUNCATE_BYTE_THRESHOLD = 50 * 1024; // 50KB 渲染降级门禁
export const RENDER_TRUNCATE_MAX_CHARS = 2000;           // 默认渲染前 2000 字符

export const isContentOverRenderThreshold = (content) => {
  if (typeof content !== 'string') return false;
  return content.length > RENDER_TRUNCATE_BYTE_THRESHOLD;
};

export const getRenderTruncatedContent = (content, maxChars = RENDER_TRUNCATE_MAX_CHARS) => {
  if (typeof content !== 'string') return '';
  if (content.length <= maxChars) return content;
  return content.slice(0, maxChars);
};

export const getContentPreview = (content, maxLength) => {
  if (!content || typeof content !== 'string') return '';
  if (typeof maxLength === 'number' && Number.isFinite(maxLength) && maxLength > 0) {
    return content.length > maxLength ? content.slice(0, maxLength) : content;
  }
  if (content.length > RENDER_TRUNCATE_BYTE_THRESHOLD) {
    return content.slice(0, RENDER_TRUNCATE_MAX_CHARS);
  }
  return content;
};

export const getFileList = (content) => {
  if (!content || typeof content !== 'string') return [];
  return content.split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
};

export const getFileName = (path) => {
  if (typeof path !== 'string') return '';
  const trimmed = path.trim().replace(/[/\\]+$/, '');
  if (!trimmed) return path.trim();
  return trimmed.split(/[/\\]/).pop() || trimmed;
};

export const parseUrl = (url) => {
  try {
    const u = new URL(url.trim());
    const domain = u.hostname.replace(/^www\./, '');
    const path = u.pathname === '/' ? '' : u.pathname;
    // Do not leak copied/internal hostnames to third-party Google favicon servers.
    return { domain, path, favicon: null };
  } catch {
    return null;
  }
};

const OPENABLE_SCHEMES = new Set(['http:', 'https:']);
const WINDOWS_DRIVE_PATH_RE = /^[a-zA-Z]:[\\/]/;
const POSIX_KNOWN_ROOT_RE = /^\/(?:Users|home|var|etc|tmp|opt|usr|vol\d+|mnt|media|Volumes|Applications|Library|System|private|srv|root|proc|bin|sbin)(?:\/|$)/;
const POSIX_FILE_WITH_EXT_RE = /^\/(?!\/|\*)(?:[^/\0\s<>:"|?*]+\/)+[^/\0\s<>:"|?*]+\.[a-zA-Z0-9]{1,10}$/;

const normalizePathCandidate = (line) => {
  if (typeof line !== 'string') return '';
  const trimmed = line.trim();
  if (!trimmed) return '';
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('\'') && trimmed.endsWith('\''))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
};

const isLikelyAbsolutePath = (candidate) => {
  if (WINDOWS_DRIVE_PATH_RE.test(candidate)) return true;
  if (!candidate.startsWith('/') || candidate.startsWith('//') || candidate.startsWith('/*')) {
    return false;
  }
  return POSIX_KNOWN_ROOT_RE.test(candidate) || POSIX_FILE_WITH_EXT_RE.test(candidate);
};

const MAX_EXTRACTION_SCAN_LENGTH = 64 * 1024;

export const extractOpenableUrls = (content, maxUrls = 5) => {
  if (!content || typeof content !== 'string') return [];

  const scanText = content.length > MAX_EXTRACTION_SCAN_LENGTH
    ? content.slice(0, MAX_EXTRACTION_SCAN_LENGTH)
    : content;
  const urls = [];
  const seen = new Set();
  const links = findLinks(scanText);

  for (const link of links) {
    if (urls.length >= maxUrls) break;
    if (link.type !== 'url') continue;

    try {
      const parsed = new URL(link.href || link.value || '');
      if (!OPENABLE_SCHEMES.has(parsed.protocol)) continue;
      const normalized = parsed.toString();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      urls.push(normalized);
    } catch {
      // Ignore malformed candidates.
    }
  }

  return urls;
};

export const extractOpenableFilePaths = (content, maxPaths = 5) => {
  if (!content || typeof content !== 'string') return [];

  const scanText = content.length > MAX_EXTRACTION_SCAN_LENGTH
    ? content.slice(0, MAX_EXTRACTION_SCAN_LENGTH)
    : content;
  const paths = [];
  const seen = new Set();
  const lines = scanText.split(/\r?\n/);

  for (const line of lines) {
    if (paths.length >= maxPaths) break;
    const normalized = normalizePathCandidate(line);
    if (!normalized || !isLikelyAbsolutePath(normalized)) continue;
    const dedupeKey = normalized.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    paths.push(normalized);
  }

  return paths;
};

export const getLinkPreviewTitle = (item) => {
  if (!item?.metadata) return null;
  try {
    const metadata = JSON.parse(item.metadata);
    const title = metadata?.link_preview?.title;
    if (typeof title !== 'string') return null;
    const trimmed = title.trim();
    return trimmed || null;
  } catch {
    return null;
  }
};

const TIMESTAMP_SECONDS_RE = /^\d{10}$/;
const TIMESTAMP_MILLISECONDS_RE = /^\d{13}$/;
const MIN_REASONABLE_TIMESTAMP_MS = Date.UTC(2000, 0, 1, 0, 0, 0);
const MAX_REASONABLE_TIMESTAMP_MS = Date.UTC(2100, 0, 1, 0, 0, 0);

const trimTimestampCandidate = (value) => {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('\'') && trimmed.endsWith('\''))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
};

export const detectTimestampCandidate = (value) => {
  const candidate = trimTimestampCandidate(value);
  if (!candidate || /\s/.test(candidate)) {
    return null;
  }

  let milliseconds = null;
  let unit = null;

  if (TIMESTAMP_SECONDS_RE.test(candidate)) {
    milliseconds = Number(candidate) * 1000;
    unit = 's';
  } else if (TIMESTAMP_MILLISECONDS_RE.test(candidate)) {
    milliseconds = Number(candidate);
    unit = 'ms';
  }

  if (milliseconds === null || !Number.isFinite(milliseconds)) {
    return null;
  }

  if (milliseconds < MIN_REASONABLE_TIMESTAMP_MS || milliseconds > MAX_REASONABLE_TIMESTAMP_MS) {
    return null;
  }

  const date = new Date(milliseconds);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return {
    raw: candidate,
    unit,
    milliseconds,
  };
};

const ISO_OR_DATE_RE = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const CHINESE_DATE_RE = /^(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2})(?::(\d{2})(?::(\d{2}))?|时(\d{1,2})分(?:(\d{1,2})秒)?))?$/;
const TIME_ONLY_RE = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

const isValidChineseDate = (candidate) => {
  const m = CHINESE_DATE_RE.exec(candidate);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const hour = m[4] !== undefined ? Number(m[4]) : 0;
  const minute = m[5] !== undefined ? Number(m[5]) : (m[7] !== undefined ? Number(m[7]) : 0);
  const second = m[6] !== undefined ? Number(m[6]) : (m[8] !== undefined ? Number(m[8]) : 0);
  if (hour > 23 || minute > 59 || second > 59) return false;
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
};

export const isDateTimeCandidate = (value) => {
  if (typeof value !== 'string') return false;
  const candidate = trimTimestampCandidate(value);
  if (!candidate || candidate.length > 50 || candidate.includes('\n')) {
    return false;
  }

  if (detectTimestampCandidate(candidate)) {
    return true;
  }

  if (ISO_OR_DATE_RE.test(candidate)) {
    const parsed = Date.parse(candidate.replace(/\//g, '-'));
    if (!Number.isNaN(parsed)) {
      const year = new Date(parsed).getFullYear();
      if (year >= 1970 && year <= 2100) return true;
    }
  }

  if (isValidChineseDate(candidate)) {
    return true;
  }

  if (TIME_ONLY_RE.test(candidate)) {
    return true;
  }

  return false;
};

export const formatTimestampCandidate = (candidate, language) => {
  if (!candidate || typeof candidate.milliseconds !== 'number') {
    return '';
  }

  const date = new Date(candidate.milliseconds);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return formatDateLocalized(date, language, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
};

const COLOR_TEXT_MAX_LENGTH = 64;

const trimQuotedCandidate = (value) => {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('\'') && trimmed.endsWith('\''))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
};

const clampByte = (value) => Math.max(0, Math.min(255, value | 0));

const toHexByte = (value) => clampByte(value).toString(16).toUpperCase().padStart(2, '0');

const toAlphaText = (alpha) => String(Number(alpha.toFixed(3)));

const rgbToHsl = (r, g, b) => {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === rn) {
      h = ((gn - bn) / delta) % 6;
    } else if (max === gn) {
      h = (bn - rn) / delta + 2;
    } else {
      h = (rn - gn) / delta + 4;
    }
  }

  h = Math.round((h * 60 + 360) % 360);
  const l = (max + min) / 2;
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));

  return {
    h,
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
};

let colorProbeContext = null;

const getColorProbeContext = () => {
  if (colorProbeContext) return colorProbeContext;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  colorProbeContext = canvas.getContext('2d', { willReadFrequently: true });
  return colorProbeContext;
};

const supportsCssColor = (candidate) => {
  if (!candidate) return false;
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
    return CSS.supports('color', candidate);
  }
  if (typeof document === 'undefined') {
    return false;
  }
  const probe = document.createElement('option');
  probe.style.color = '';
  probe.style.color = candidate;
  return probe.style.color !== '';
};

const CSS_SYSTEM_COLOR_KEYWORDS = new Set([
  'accentcolor', 'accentcolortext', 'activetext', 'buttonborder', 'buttonface',
  'buttontext', 'canvas', 'canvastext', 'field', 'fieldtext', 'graytext',
  'highlight', 'highlighttext', 'linktext', 'mark', 'marktext', 'selecteditem',
  'selecteditemtext', 'visitedtext', 'currentcolor', 'transparent',
  'activeborder', 'activecaption', 'appworkspace', 'background', 'buttonhighlight',
  'buttonshadow', 'captiontext', 'inactiveborder', 'inactivecaption',
  'inactivecaptiontext', 'infobackground', 'infotext', 'menu', 'menutext',
  'scrollbar', 'threeddarkshadow', 'threedface', 'threedhighlight',
  'threedlightshadow', 'threedshadow', 'window', 'windowframe', 'windowtext',
]);

const normalizeRawRgbTriplet = (candidate) => {
  if (!candidate || !candidate.includes(',')) return null;

  const tokens = candidate.split(',').map((token) => token.trim());
  if (tokens.length !== 3) return null;
  if (!tokens.every((token) => /^\d{1,3}$/.test(token))) return null;

  const [r, g, b] = tokens.map((token) => Number(token));
  if ([r, g, b].some((value) => !Number.isFinite(value) || value < 0 || value > 255)) {
    return null;
  }

  return `rgb(${r}, ${g}, ${b})`;
};

export const parsePureColorText = (value) => {
  const candidate = trimQuotedCandidate(value);
  if (!candidate || candidate.length > COLOR_TEXT_MAX_LENGTH) {
    return null;
  }
  if (/[\r\n]/.test(candidate)) {
    return null;
  }
  if (CSS_SYSTEM_COLOR_KEYWORDS.has(candidate.toLowerCase())) {
    return null;
  }
  const normalizedColor = normalizeRawRgbTriplet(candidate) || candidate;
  if (!supportsCssColor(normalizedColor)) {
    return null;
  }

  const ctx = getColorProbeContext();
  if (!ctx) {
    return null;
  }

  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = 'rgba(0, 0, 0, 0)';
  ctx.fillStyle = normalizedColor;
  ctx.fillRect(0, 0, 1, 1);
  const rgba = ctx.getImageData(0, 0, 1, 1).data;
  const r = rgba[0];
  const g = rgba[1];
  const b = rgba[2];
  const alpha = rgba[3] / 255;
  const alphaText = toAlphaText(alpha);

  if (alpha === 0) {
    return null;
  }

  const hex = alpha < 1
    ? `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}${toHexByte(Math.round(alpha * 255))}`
    : `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
  const rgb = alpha < 1
    ? `rgba(${r}, ${g}, ${b}, ${alphaText})`
    : `rgb(${r}, ${g}, ${b})`;
  const hslInfo = rgbToHsl(r, g, b);
  const hsl = alpha < 1
    ? `hsla(${hslInfo.h}, ${hslInfo.s}%, ${hslInfo.l}%, ${alphaText})`
    : `hsl(${hslInfo.h}, ${hslInfo.s}%, ${hslInfo.l}%)`;

  return {
    raw: candidate,
    previewCss: alpha < 1 ? `rgba(${r}, ${g}, ${b}, ${alphaText})` : `rgb(${r}, ${g}, ${b})`,
    hex,
    rgb,
    hsl,
  };
};
