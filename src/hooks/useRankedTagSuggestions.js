import { useMemo } from 'react';
import { getTags, hasReservedTagPrefix } from '../utils/tagHelpers';

/**
 * Computes frequency/recency-ranked user tag suggestions filtered against
 * currently applied tags and the user's partial query.
 */
function useRankedTagSuggestions(items, currentTags = [], query = '', limit = 8) {
  const rankedUserTags = useMemo(() => {
    const statsByTag = new Map();
    (items || []).forEach((candidate) => {
      const rankTimestamp = Math.max(candidate?.updated_at || 0, candidate?.created_at || 0);
      const parsedTags = getTags(candidate?.tags);
      const uniqueUserTags = new Set(
        parsedTags.filter((tag) => typeof tag === 'string' && !hasReservedTagPrefix(tag)),
      );
      uniqueUserTags.forEach((tag) => {
        const normalized = tag.trim();
        if (!normalized) return;
        const existing = statsByTag.get(normalized);
        if (existing) {
          existing.count += 1;
          if (rankTimestamp > existing.lastUsedAt) existing.lastUsedAt = rankTimestamp;
          return;
        }
        statsByTag.set(normalized, { tag: normalized, count: 1, lastUsedAt: rankTimestamp });
      });
    });

    return Array.from(statsByTag.values())
      .sort((a, b) => (
        b.count - a.count
        || b.lastUsedAt - a.lastUsedAt
        || a.tag.localeCompare(b.tag)
      ))
      .map((stat) => stat.tag);
  }, [items]);

  return useMemo(() => {
    const normalizedQuery = String(query || '').trim().toLowerCase();
    const existingTags = new Set((currentTags || []).map((tag) => String(tag).trim().toLowerCase()));
    const availableTags = rankedUserTags.filter((tag) => !existingTags.has(tag.toLowerCase()));

    if (!normalizedQuery) return availableTags.slice(0, limit);

    const prefixMatches = [];
    const partialMatches = [];
    availableTags.forEach((tag) => {
      const lowered = tag.toLowerCase();
      if (!lowered.includes(normalizedQuery)) return;
      if (lowered.startsWith(normalizedQuery)) {
        prefixMatches.push(tag);
      } else {
        partialMatches.push(tag);
      }
    });
    return [...prefixMatches, ...partialMatches].slice(0, limit);
  }, [currentTags, limit, query, rankedUserTags]);
}

export default useRankedTagSuggestions;
