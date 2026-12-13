import { getRecentItemsLight, getRecentItems, getMoreItems } from '../../services/clipboardService.js';
import { detectAndUpdateCodeLanguage } from '../../services/codeDetectionService.js';
import {
  getItemsMemoryCap,
  getItemsPageSize,
  logItemsMemoryProbe,
  mergeUniqueById,
} from './historyListRuntime.js';
import { buildItemDerivations } from './itemsIndex.js';
import { applyItemPatchesToState } from './itemPatchHelper.js';

const FOCUS_FULL_REFRESH_FALLBACK_MS = 60_000;

const isDevRuntime = () => Boolean(/** @type {{ env?: { DEV?: boolean } }} */ (import.meta).env?.DEV);
const devLog = (...args) => {
  if (isDevRuntime()) {
    console.log(...args);
  }
};

const reconcileRefreshedPreviewItem = (currentPreview, refreshed) => {
  if (!currentPreview?.id || !refreshed || refreshed.id !== currentPreview.id) {
    return currentPreview;
  }
  const refreshedNewer = Number(refreshed.updated_at || 0) > Number(currentPreview.updated_at || 0);
  // Only retain previously hydrated content when the refreshed record is NOT newer
  // (or carries the same content hash). If the item was updated externally to a longer payload,
  // expose content_truncated: true so PreviewPanel can re-hydrate the newer text.
  const sameHash = Boolean(
    refreshed.content_hash
    && currentPreview.content_hash
    && refreshed.content_hash === currentPreview.content_hash
  );
  const contentUnchanged = !refreshedNewer || sameHash;
  const keepHydratedContent = !currentPreview.content_truncated
    && currentPreview.content != null
    && contentUnchanged;
  const keepHydratedOcr = !currentPreview.ocr_truncated
    && currentPreview.ocr_text != null
    && contentUnchanged;
  const nextOriginalContent = (typeof refreshed.original_content === 'string' && refreshed.original_content.length > 0)
    ? refreshed.original_content
    : (typeof currentPreview.original_content === 'string' && currentPreview.original_content.length > 0
      ? currentPreview.original_content
      : refreshed.original_content);

  return {
    ...refreshed,
    content: keepHydratedContent ? currentPreview.content : refreshed.content,
    original_content: nextOriginalContent,
    ocr_text: keepHydratedOcr ? currentPreview.ocr_text : refreshed.ocr_text,
    content_truncated: keepHydratedContent ? false : Boolean(refreshed.content_truncated),
    ocr_truncated: keepHydratedOcr ? false : Boolean(refreshed.ocr_truncated),
  };
};

export const createDataLoadingActions = (set, get) => {
  let loadItemsRequestSeq = 0;
  let loadMoreRequestSeq = 0;
  let lastLoadItemsCompletedAt = 0;

  const createCodeLanguageBatchUpdater = (isStillValid) => {
    let pendingById = new Map();
    let flushTimer = null;

    const flush = () => {
      flushTimer = null;
      if (pendingById.size === 0 || !isStillValid()) {
        pendingById.clear();
        return;
      }

      const updates = pendingById;
      pendingById = new Map();

      set((state) => {
        const patchesById = new Map();
        updates.forEach((nextLanguage, id) => {
          const existing = state.itemsById?.get(id);
          if (existing && existing.code_language === nextLanguage) return;
          patchesById.set(id, { code_language: nextLanguage });
        });
        if (patchesById.size === 0) return {};
        return applyItemPatchesToState(state, patchesById);
      });
    };

    return (id, language) => {
      if (!id || !language || !isStillValid()) return;
      pendingById.set(id, language);
      if (flushTimer != null) return;
      flushTimer = setTimeout(flush, 0);
    };
  };

  return {
    loadItems: async () => {
      const requestSeq = ++loadItemsRequestSeq;
      const startRevision = get().itemsRevision;
      const startLockEpoch = get().lockEpoch;
      devLog('[Perf:Store] loadItems START at', performance.now().toFixed(1), 'ms');
      try {
        const pageSize = getItemsPageSize();
        const memoryCap = getItemsMemoryCap();
        // Preserve loaded pagination depth on window-focus refreshes instead of collapsing back to 1 page.
        const currentLoadedCount = Array.isArray(get().items) ? get().items.length : 0;
        const fetchLimit = Math.min(memoryCap, Math.max(pageSize, currentLoadedCount));
        devLog('[Perf:Store] Calling getRecentItemsLight at', performance.now().toFixed(1), 'ms');
        let result;
        try {
          result = await getRecentItemsLight(fetchLimit);
        } catch (lightError) {
          console.warn('[Perf:Store] getRecentItemsLight failed, falling back to getRecentItems:', lightError);
          result = await getRecentItems(fetchLimit);
        }
        devLog('[Perf:Store] items returned', result.length, 'items at', performance.now().toFixed(1), 'ms');
        if (requestSeq !== loadItemsRequestSeq || get().lockEpoch !== startLockEpoch) {
          devLog('[Perf:Store] drop stale loadItems result before merge', { requestSeq, latest: loadItemsRequestSeq });
          return;
        }
        // If a local mutation occurred while this fetch was in-flight, discard the pre-mutation
        // snapshot and schedule a clean refresh so deletions/edits are never resurrected.
        if (get().itemsRevision !== startRevision) {
          devLog('[Perf:Store] itemsRevision changed during loadItems; re-fetching fresh snapshot');
          setTimeout(() => {
            const latestState = get();
            if (latestState.isLocked && latestState.hasPassword) return;
            if (requestSeq === loadItemsRequestSeq && latestState.lockEpoch === startLockEpoch) {
              void latestState.loadItems();
            }
          }, 0);
          return;
        }

        const mergedItems = mergeUniqueById([], result);

        devLog('[Perf:Store] Setting items state at', performance.now().toFixed(1), 'ms');
        lastLoadItemsCompletedAt = Date.now();
        const reachedMemoryCap = result.length >= fetchLimit && mergedItems.length >= memoryCap;
        set((state) => {
          const derivations = buildItemDerivations(mergedItems);
          const refreshedPreview = state.previewItem?.id
            ? derivations.itemsById.get(state.previewItem.id)
            : null;
          const nextPreviewItem = refreshedPreview
            ? reconcileRefreshedPreviewItem(state.previewItem, refreshedPreview)
            : state.previewItem;
          return {
            items: mergedItems,
            ...derivations,
            loading: false,
            previewItem: nextPreviewItem,
            hasMore: result.length >= fetchLimit && mergedItems.length < memoryCap,
            historyLoadStopReason: reachedMemoryCap
              ? 'memory-cap'
              : (result.length >= fetchLimit ? null : 'exhausted'),
            itemsRevision: state.itemsRevision + 1,
          };
        });

        logItemsMemoryProbe('loadItems', mergedItems, {
          fetched: result.length,
          pageSize,
          fetchLimit,
        });

        devLog('[Perf:Store] Calling detectAndUpdateCodeLanguage at', performance.now().toFixed(1), 'ms');
        const queueCodeLanguageUpdate = createCodeLanguageBatchUpdater(
          () => requestSeq === loadItemsRequestSeq && get().lockEpoch === startLockEpoch,
        );
        void detectAndUpdateCodeLanguage(mergedItems, queueCodeLanguageUpdate);

        devLog('[Perf:Store] loadItems COMPLETE at', performance.now().toFixed(1), 'ms');
      } catch (error) {
        if (requestSeq !== loadItemsRequestSeq) return;
        console.error('[Perf:Store] loadItems ERROR at', performance.now().toFixed(1), 'ms:', error);
        if (get().loading) set({ loading: false });
      }
    },

    loadMore: async () => {
      const { hasMore, loadingMore, items, itemsRevision, lockEpoch } = get();
      if (!hasMore || loadingMore) return;
      const reqSeq = ++loadMoreRequestSeq;
      const startLockEpoch = lockEpoch;
      set({ loadingMore: true });
      const requestOffset = items.length;
      const requestRevision = itemsRevision;
      const pageSize = getItemsPageSize();
      const memoryCap = getItemsMemoryCap();
      try {
        const more = await getMoreItems(pageSize, requestOffset);
        if (
          reqSeq !== loadMoreRequestSeq
          || get().lockEpoch !== startLockEpoch
          || get().itemsRevision !== requestRevision
        ) {
          return;
        }
        let mergedItemsSnapshot = null;
        set((state) => {
          let merged = mergeUniqueById(state.items, more);
          const truncatedByCap = merged.length > memoryCap;
          const reachedMemoryCap = truncatedByCap || (merged.length >= memoryCap && more.length >= pageSize);
          if (truncatedByCap) {
            merged = merged.slice(0, memoryCap);
          }
          mergedItemsSnapshot = merged;
          return {
            items: merged,
            ...buildItemDerivations(merged),
            hasMore: more.length >= pageSize && merged.length < memoryCap,
            historyLoadStopReason: reachedMemoryCap
              ? 'memory-cap'
              : (more.length >= pageSize ? null : 'exhausted'),
            itemsRevision: state.itemsRevision + 1,
          };
        });
        if (mergedItemsSnapshot) {
          logItemsMemoryProbe('loadMore', mergedItemsSnapshot, {
            fetched: more.length,
            offset: requestOffset,
            pageSize,
            hasMoreAfter: more.length >= pageSize,
            memoryCap,
          });
        }
        const queueCodeLanguageUpdate = createCodeLanguageBatchUpdater(
          () => reqSeq === loadMoreRequestSeq && get().lockEpoch === startLockEpoch,
        );
        void detectAndUpdateCodeLanguage(more, queueCodeLanguageUpdate);
      } catch (error) {
        console.error('加载更多失败:', error);
      } finally {
        if (reqSeq === loadMoreRequestSeq) {
          set({ loadingMore: false });
        }
      }
    },

    syncItemsIfStale: async () => {
      const state = get();
      if (state.isLocked && state.hasPassword) return;
      const startLockEpoch = state.lockEpoch;
      const currentItems = Array.isArray(state.items) ? state.items : [];
      if (currentItems.length === 0) {
        await get().loadItems();
        return;
      }

      const now = Date.now();
      if (now - lastLoadItemsCompletedAt >= FOCUS_FULL_REFRESH_FALLBACK_MS) {
        if (!state.isOrderLocked) {
          await get().loadItems();
        }
        return;
      }

      try {
        const latestHead = await getRecentItemsLight(1);
        const latestState = get();
        if (latestState.lockEpoch !== startLockEpoch || (latestState.isLocked && latestState.hasPassword)) {
          return;
        }
        const topRemote = Array.isArray(latestHead) ? latestHead[0] : null;
        if (latestState.isOrderLocked) {
          // While order-locked, avoid clobbering manual reading position if topRemote is already known.
          if (!topRemote?.id || latestState.itemsById?.has(topRemote.id)) {
            return;
          }
        }
        const topLocal = latestState.items[0] || null;
        const changed = (
          (topRemote?.id || null) !== (topLocal?.id || null)
          || Number(topRemote?.updated_at || 0) !== Number(topLocal?.updated_at || 0)
        );
        if (changed) {
          await get().loadItems();
        }
      } catch {
        const latestState = get();
        if (latestState.lockEpoch !== startLockEpoch || (latestState.isLocked && latestState.hasPassword)) {
          return;
        }
        await get().loadItems();
      }
    },
  };
};
