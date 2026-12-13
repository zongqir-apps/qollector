/**
 * Volatile in-memory session cache for ephemeral E2EE share links.
 * Decryption keys (`#keyB64`) are NEVER persisted into SQLite `item.metadata`
 * so unencrypted exports, MCP tools, and long-term DB storage never leak share keys.
 */

const MAX_SESSION_SHARE_CACHE_ENTRIES = 100;
const sessionShareCache = new Map();

const normalizeRelayUrl = (relayUrl) => String(relayUrl || '').trim().replace(/\/+$/, '');

const buildSessionCacheKey = (itemId, provider) => `${String(itemId || '')}::${String(provider || '')}`;

const isCacheEntryValidForItem = (entry, item, relayUrl) => {
  if (!entry?.url || !entry?.expires_at) return false;
  if (Date.now() / 1000 > entry.expires_at) return false;
  if (normalizeRelayUrl(entry.relay_url) !== normalizeRelayUrl(relayUrl)) return false;
  if (entry.content_hash && item?.content_hash && entry.content_hash !== item.content_hash) {
    return false;
  }
  if (entry.updated_at && item?.updated_at && entry.updated_at !== item.updated_at) {
    return false;
  }
  return true;
};

export const clearShareCache = () => {
  sessionShareCache.clear();
};

export const getShareCache = (item, provider, relayUrl = '') => {
  if (!item) return null;

  if (item.id) {
    const key = buildSessionCacheKey(item.id, provider);
    const memEntry = sessionShareCache.get(key);
    if (memEntry) {
      if (isCacheEntryValidForItem(memEntry, item, relayUrl)) {
        return memEntry;
      }
      sessionShareCache.delete(key);
    }
  }

  // Read-only backward compatibility for legacy metadata entries (never written back).
  try {
    if (!item.metadata || typeof item.metadata !== 'string') return null;
    const meta = JSON.parse(item.metadata);
    const legacyEntry = meta?.share_cache?.[provider];
    if (isCacheEntryValidForItem(legacyEntry, item, relayUrl)) {
      return legacyEntry;
    }
    return null;
  } catch {
    return null;
  }
};

export const saveShareCache = (item, provider, url, ttlSeconds, relayUrl = '') => {
  if (!item?.id || !provider || !url) return null;
  const ttl = Number(ttlSeconds);
  const safeTtl = Number.isFinite(ttl) && ttl > 0 ? ttl : 600;
  const key = buildSessionCacheKey(item.id, provider);

  if (sessionShareCache.has(key)) {
    sessionShareCache.delete(key);
  } else if (sessionShareCache.size >= MAX_SESSION_SHARE_CACHE_ENTRIES) {
    const oldestKey = sessionShareCache.keys().next().value;
    if (oldestKey !== undefined) {
      sessionShareCache.delete(oldestKey);
    }
  }

  const entry = {
    url,
    expires_at: Math.floor(Date.now() / 1000) + safeTtl,
    relay_url: normalizeRelayUrl(relayUrl),
    content_hash: item.content_hash || null,
    updated_at: item.updated_at ?? null,
  };
  sessionShareCache.set(key, entry);
  return entry;
};
