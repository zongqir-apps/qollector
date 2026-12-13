import { invoke } from '@tauri-apps/api/core';

const normalizeRelayUrl = (relayUrl) => String(relayUrl || '').trim().replace(/\/+$/, '');

// Cache is stored in item.metadata as JSON:
// { share_cache: { [provider]: { url, expires_at, relay_url, content_hash, updated_at } } }
export const getShareCache = (item, provider, relayUrl = '') => {
  try {
    const meta = JSON.parse(item.metadata || '{}');
    const entry = meta?.share_cache?.[provider];
    if (!entry?.url || !entry?.expires_at) return null;
    if (Date.now() / 1000 > entry.expires_at) return null;
    const expectedRelay = normalizeRelayUrl(relayUrl);
    if (normalizeRelayUrl(entry.relay_url) !== expectedRelay) return null;
    if (entry.content_hash && item.content_hash && entry.content_hash !== item.content_hash) {
      return null;
    }
    if (entry.updated_at && item.updated_at && entry.updated_at !== item.updated_at) {
      return null;
    }
    return entry;
  } catch {
    return null;
  }
};

export const saveShareCache = async (item, provider, url, ttlSeconds, relayUrl = '') => {
  try {
    // Re-read the latest item from SQLite after upload so concurrent tags, notes,
    // or translations added during the network call are never clobbered.
    const latest = (await invoke('get_item_by_id', { id: item.id }).catch(() => null)) || item;
    const meta = JSON.parse(latest.metadata || '{}');
    const nextMeta = {
      ...(meta && typeof meta === 'object' ? meta : {}),
      share_cache: {
        ...(meta?.share_cache && typeof meta.share_cache === 'object' ? meta.share_cache : {}),
        [provider]: {
          url,
          expires_at: Math.floor(Date.now() / 1000) + ttlSeconds,
          relay_url: normalizeRelayUrl(relayUrl),
          content_hash: latest.content_hash || item.content_hash || null,
          updated_at: latest.updated_at ?? item.updated_at ?? null,
        },
      },
    };
    const nextMetadataStr = JSON.stringify(nextMeta);
    const updatedItem = {
      ...latest,
      metadata: nextMetadataStr,
      content_updated: false,
      updated_at: latest.updated_at, // keep original updated_at
    };
    await invoke('update_item', { item: updatedItem });
    return nextMetadataStr;
  } catch (error) {
    console.error('save share cache failed:', error);
    return null;
  }
};
