import { getRecentItemsLight, getRecentItems, getMoreItems } from '../../services/clipboardService.js';
import { detectAndUpdateCodeLanguage } from '../../services/codeDetectionService.js';
import {
  getItemsMemoryCap,
  getItemsPageSize,
  logItemsMemoryProbe,
  mergeUniqueById,
} from './historyListRuntime.js';
import { buildItemDerivations } from './itemsIndex.js';

let loadItemsRequestSeq = 0;
let loadMoreRequestSeq = 0;
let lastLoadItemsCompletedAt = 0;
const FOCUS_FULL_REFRESH_FALLBACK_MS = 60_000;

const isDevRuntime = () => Boolean(/** @type {{ env?: { DEV?: boolean } }} */ (import.meta).env?.DEV);
const devLog = (...args) => {
  if (isDevRuntime()) {
    console.log(...args);
  }
};

const createCodeLanguageBatchUpdater = (set) => {
  let pendingById = new Map();
  let flushTimer = null;

  const flush = () => {
    flushTimer = null;
    if (pendingById.size === 0) return;

    const updates = pendingById;
    pendingById = new Map();

    set((state) => {
      let changed = false;
      const nextItems = state.items.map((item) => {
        const nextLanguage = updates.get(item.id);
        if (!nextLanguage || item.code_language === nextLanguage) {
          return item;
        }
        changed = true;
        return {
          ...item,
          code_language: nextLanguage,
        };
      });

      if (!changed) return {};
      return {
        items: nextItems,
        ...buildItemDerivations(nextItems),
      };
    });
  };

  return (id, language) => {
    if (!id || !language) return;
    pendingById.set(id, language);
    if (flushTimer != null) return;
    flushTimer = setTimeout(flush, 0);
  };
};

export const createDataLoadingActions = (set, get) => ({
  loadItems: async () => {
    const requestSeq = ++loadItemsRequestSeq;
    const startRevision = get().itemsRevision;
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
      if (requestSeq !== loadItemsRequestSeq) {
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
          if (requestSeq === loadItemsRequestSeq) {
            void latestState.loadItems();
          }
        }, 0);
        return;
      }

      const { loading } = get();
      const mergedItems = mergeUniqueById([], result);

      devLog('[Perf:Store] Setting items state at', performance.now().toFixed(1), 'ms');
      lastLoadItemsCompletedAt = Date.now();
      const reachedMemoryCap = result.length >= fetchLimit && mergedItems.length >= memoryCap;
      set((state) => {
        const derivations = buildItemDerivations(mergedItems);
        let nextPreviewItem = state.previewItem;
        if (state.previewItem?.id) {
          const refreshed = derivations.itemsById.get(state.previewItem.id);
          if (refreshed) {
            const refreshedNewer = Number(refreshed.updated_at || 0) > Number(state.previewItem.updated_at || 0);
            const keepHydratedContent = !state.previewItem.content_truncated
              && state.previewItem.content != null
              && (!refreshedNewer || refreshed.content_truncated);
            const keepHydratedOcr = !state.previewItem.ocr_truncated
              && state.previewItem.ocr_text != null
              && (!refreshedNewer || refreshed.ocr_truncated);
            nextPreviewItem = {
              ...refreshed,
              content: keepHydratedContent ? state.previewItem.content : refreshed.content,
              original_content: state.previewItem.original_content ?? refreshed.original_content,
              ocr_text: keepHydratedOcr ? state.previewItem.ocr_text : refreshed.ocr_text,
              content_truncated: keepHydratedContent ? false : Boolean(refreshed.content_truncated),
              ocr_truncated: keepHydratedOcr ? false : Boolean(refreshed.ocr_truncated),
            };
          }
        }
        return {
          items: mergedItems,
          ...derivations,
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
      const queueCodeLanguageUpdate = createCodeLanguageBatchUpdater(set);
      detectAndUpdateCodeLanguage(mergedItems, (id, lang) => {
        if (requestSeq !== loadItemsRequestSeq) return;
        queueCodeLanguageUpdate(id, lang);
      });

      // AI enrichment for newly-copied items is handled by backend ClipboardManager.
      // Avoid front-end list scanning auto generation here to prevent duplicate AI requests.

      if (loading && requestSeq === loadItemsRequestSeq) {
        devLog('[Perf:Store] Setting loading=false at', performance.now().toFixed(1), 'ms');
        set({ loading: false });
      }

      devLog('[Perf:Store] loadItems COMPLETE at', performance.now().toFixed(1), 'ms');
    } catch (error) {
      if (requestSeq !== loadItemsRequestSeq) return;
      console.error('[Perf:Store] loadItems ERROR at', performance.now().toFixed(1), 'ms:', error);
      if (get().loading) set({ loading: false });
    }
  },

  loadMore: async () => {
    const { hasMore, loadingMore, items, itemsRevision } = get();
    if (!hasMore || loadingMore) return;
    const reqSeq = ++loadMoreRequestSeq;
    set({ loadingMore: true });
    const requestOffset = items.length;
    const requestRevision = itemsRevision;
    const pageSize = getItemsPageSize();
    const memoryCap = getItemsMemoryCap();
    try {
      const more = await getMoreItems(pageSize, requestOffset);
      if (reqSeq !== loadMoreRequestSeq || get().itemsRevision !== requestRevision) return;
      let mergedItemsSnapshot = null;
      set((state) => {
        let merged = mergeUniqueById(state.items, more);
        const reachedMemoryCap = merged.length >= memoryCap && more.length >= pageSize;
        if (merged.length > memoryCap) {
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
      const queueCodeLanguageUpdate = createCodeLanguageBatchUpdater(set);
      detectAndUpdateCodeLanguage(more, (id, lang) => {
        if (reqSeq !== loadMoreRequestSeq) return;
        queueCodeLanguageUpdate(id, lang);
      });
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
    const currentItems = Array.isArray(state.items) ? state.items : [];
    if (currentItems.length === 0) {
      await get().loadItems();
      return;
    }

    const now = Date.now();
    if (now - lastLoadItemsCompletedAt >= FOCUS_FULL_REFRESH_FALLBACK_MS) {
      await get().loadItems();
      return;
    }

    try {
      const latestHead = await getRecentItemsLight(1);
      const topRemote = Array.isArray(latestHead) ? latestHead[0] : null;
      const topLocal = currentItems[0] || null;
      const changed = (
        (topRemote?.id || null) !== (topLocal?.id || null)
        || Number(topRemote?.updated_at || 0) !== Number(topLocal?.updated_at || 0)
      );
      if (changed) {
        await get().loadItems();
      }
    } catch {
      await get().loadItems();
    }
  },
});
