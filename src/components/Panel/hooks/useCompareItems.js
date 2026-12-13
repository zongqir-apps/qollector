import { useCallback, useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import useAppStore from '../../../store/useAppStore';
import { hydrateItemsIfNeeded } from '../../../store/modules/itemHydration';
import { selectItemsByIds } from '../utils/compareDiff';

export { selectItemsByIds };

export function useCompareItems() {
  const compareCandidateIds = useAppStore((s) => s.compareCandidateIds);
  const compareItemIds = useAppStore((s) => s.compareItemIds);
  const [hydratedItemsById, setHydratedItemsById] = useState({});

  const candidateIds = useMemo(() => {
    const sourceIds = Array.isArray(compareCandidateIds) && compareCandidateIds.length >= 2
      ? compareCandidateIds
      : compareItemIds;
    const normalized = [];
    sourceIds.forEach((id) => {
      if (!id || normalized.includes(id)) return;
      normalized.push(id);
    });
    return normalized;
  }, [compareCandidateIds, compareItemIds]);

  const activeCompareIds = useMemo(
    () => (Array.isArray(compareItemIds) ? compareItemIds.filter(Boolean).slice(0, 2) : []),
    [compareItemIds],
  );

  const candidateItems = useAppStore(
    useShallow((state) => selectItemsByIds(state, candidateIds)),
  );
  const activeCompareItems = useAppStore(
    useShallow((state) => selectItemsByIds(state, activeCompareIds)),
  );

  const compareItems = useMemo(() => {
    if (activeCompareItems.length === 2 && activeCompareItems[0].id !== activeCompareItems[1].id) {
      return activeCompareItems;
    }
    return candidateItems.slice(0, 2);
  }, [activeCompareItems, candidateItems]);

  const [rawLeftItem, rawRightItem] = compareItems;

  useEffect(() => {
    const targets = [rawLeftItem, rawRightItem].filter(
      (candidate) => candidate?.id && (candidate.content_truncated || candidate.ocr_truncated),
    );
    if (targets.length === 0) return undefined;

    let cancelled = false;
    hydrateItemsIfNeeded(targets)
      .then((hydratedList) => {
        if (cancelled || !Array.isArray(hydratedList) || hydratedList.length === 0) return;
        setHydratedItemsById((prev) => {
          const activeIds = new Set([rawLeftItem?.id, rawRightItem?.id].filter(Boolean));
          const next = {};
          let changed = false;
          for (const [id, entry] of Object.entries(prev)) {
            if (activeIds.has(id)) {
              next[id] = entry;
            } else {
              changed = true;
            }
          }
          hydratedList.forEach((fullItem) => {
            if (!fullItem?.id) return;
            const existing = next[fullItem.id];
            if (
              !existing
              || existing.updated_at !== fullItem.updated_at
              || existing.content !== fullItem.content
              || existing.ocr_text !== fullItem.ocr_text
            ) {
              next[fullItem.id] = fullItem;
              changed = true;
            }
          });
          return changed ? next : prev;
        });
      })
      .catch((error) => {
        console.warn('[ComparePanel] hydrate compare items failed:', error);
      });

    return () => {
      cancelled = true;
    };
  }, [rawLeftItem, rawRightItem]);

  const mergeHydratedItem = useCallback((baseItem) => {
    if (!baseItem?.id) return baseItem;
    const hydrated = hydratedItemsById[baseItem.id];
    if (!hydrated) return baseItem;
    const baseUpdatedNewer = Number(hydrated.updated_at || 0) < Number(baseItem.updated_at || 0);
    // Only drop hydrated full payload if baseItem itself carries an un-truncated newer payload;
    // otherwise keep hydrated text across 1s favorite/copy timestamp bumps.
    if (baseUpdatedNewer && !baseItem.content_truncated && !baseItem.ocr_truncated) {
      return baseItem;
    }
    return {
      ...baseItem,
      content: baseItem.content_truncated && hydrated.content != null ? hydrated.content : baseItem.content,
      ocr_text: baseItem.ocr_truncated && hydrated.ocr_text != null ? hydrated.ocr_text : baseItem.ocr_text,
      content_truncated: baseItem.content_truncated && hydrated.content != null ? false : baseItem.content_truncated,
      ocr_truncated: baseItem.ocr_truncated && hydrated.ocr_text != null ? false : baseItem.ocr_truncated,
    };
  }, [hydratedItemsById]);

  const leftItem = useMemo(() => mergeHydratedItem(rawLeftItem), [mergeHydratedItem, rawLeftItem]);
  const rightItem = useMemo(() => mergeHydratedItem(rawRightItem), [mergeHydratedItem, rawRightItem]);

  return {
    candidateItems,
    leftItem,
    rightItem,
    canSwitchCandidate: candidateItems.length > 2 && Boolean(leftItem && rightItem),
  };
}

export default useCompareItems;
