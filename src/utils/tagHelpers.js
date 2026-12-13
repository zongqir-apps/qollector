const AI_TAG_PREFIX = 'AI:';
// Legacy compatibility: '\u93c9\u30e6\u7c2e:' / '\u7eeb\u8bf2\u7037:' preserve GBK-mojibake system tags from early Windows builds.
const SOURCE_TAG_PREFIXES = ['\u6765\u6e90:', 'Source:', 'source:', '\u93c9\u30e6\u7c2e:'];
const TYPE_TAG_PREFIXES = ['\u7c7b\u578b:', 'Type:', 'type:', '\u7eeb\u8bf2\u7037:'];
const RESERVED_TAG_PREFIXES = [
  AI_TAG_PREFIX.toLowerCase(),
  ...SOURCE_TAG_PREFIXES.map((prefix) => prefix.toLowerCase()),
  ...TYPE_TAG_PREFIXES.map((prefix) => prefix.toLowerCase()),
];

const findPrefix = (value, prefixes) => (
  prefixes.find((prefix) => value.startsWith(prefix)) || null
);

const withCustomPrefix = (prefixes, customPrefix) => {
  if (typeof customPrefix !== 'string') return prefixes;
  const normalized = customPrefix.trim();
  if (!normalized) return prefixes;
  return [normalized, ...prefixes];
};

const resolveTranslatedPrefix = (t, key, fallback) => {
  if (typeof t !== 'function') return fallback;
  const translated = t(key, { defaultValue: fallback });
  if (typeof translated !== 'string') return fallback;
  const normalized = translated.trim();
  return normalized || fallback;
};

export const getTags = (tagsStr) => {
  if (!tagsStr) return [];
  if (Array.isArray(tagsStr)) {
    return tagsStr.filter((entry) => typeof entry === 'string' && entry.trim().length > 0);
  }
  try {
    const parsed = JSON.parse(tagsStr);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => typeof entry === 'string' && entry.trim().length > 0);
  } catch {
    return [];
  }
};

const parseSourceMetadata = (metadataStr) => {
  if (!metadataStr) return null;
  if (typeof metadataStr === 'object' && !Array.isArray(metadataStr)) return metadataStr;
  if (typeof metadataStr !== 'string') return null;
  try {
    const parsed = JSON.parse(metadataStr);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const normalizeSourceAppName = (rawApp) => {
  if (typeof rawApp !== 'string') return 'Unknown';
  let appName = rawApp.trim() || 'Unknown';
  if (appName.toLowerCase().endsWith('.exe')) {
    appName = appName.slice(0, -4);
  }
  return appName || 'Unknown';
};

export const getSourceApp = (metadataStr) => {
  const metadata = parseSourceMetadata(metadataStr);
  if (!metadata) return 'Unknown';
  return normalizeSourceAppName(metadata.source_app);
};

export const getSourceDisplay = (metadataStr) => {
  const metadata = parseSourceMetadata(metadataStr);
  if (!metadata) return null;
  const appName = normalizeSourceAppName(metadata.source_app);
  if (appName === 'Unknown') return null;
  const windowTitle = typeof metadata.window_title === 'string' ? metadata.window_title.trim() : '';
  if (windowTitle) return `${appName} · ${windowTitle}`;
  return appName;
};

export const buildSourceTag = (sourceApp, t) => {
  if (!sourceApp || sourceApp === 'Unknown') return null;
  return `${resolveTranslatedPrefix(t, 'tag.source', 'Source:')}${sourceApp}`;
};

export const buildTypeTag = (itemType, t) => {
  if (!itemType) return null;
  const typeLabel = typeof t === 'function'
    ? t(`tag.types.${itemType}`, { defaultValue: itemType })
    : itemType;
  if (typeof typeLabel !== 'string' || !typeLabel.trim()) return null;
  return `${resolveTranslatedPrefix(t, 'tag.type', 'Type:')}${typeLabel}`;
};

export const parseSystemTag = (tag, options = {}) => {
  if (typeof tag !== 'string') {
    return { kind: 'user', displayText: '' };
  }
  if (tag.slice(0, AI_TAG_PREFIX.length).toLowerCase() === AI_TAG_PREFIX.toLowerCase()) {
    return { kind: 'ai', displayText: tag.slice(AI_TAG_PREFIX.length) };
  }

  const sourcePrefix = findPrefix(
    tag,
    withCustomPrefix(SOURCE_TAG_PREFIXES, options.sourcePrefix),
  );
  if (sourcePrefix) {
    return { kind: 'source', displayText: tag.slice(sourcePrefix.length) };
  }

  const typePrefix = findPrefix(
    tag,
    withCustomPrefix(TYPE_TAG_PREFIXES, options.typePrefix),
  );
  if (typePrefix) {
    return { kind: 'type', displayText: tag.slice(typePrefix.length) };
  }

  return { kind: 'user', displayText: tag };
};

export const hasReservedTagPrefix = (tag) => {
  const normalized = typeof tag === 'string' ? tag.trim().toLowerCase() : '';
  if (!normalized) return false;
  return RESERVED_TAG_PREFIXES.some((prefix) => normalized.startsWith(prefix));
};
