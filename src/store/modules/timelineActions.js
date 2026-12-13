import { invoke } from '@tauri-apps/api/core';

let timelineLoadSeq = 0;
let timelineSummarySeq = 0;

const formatLocalDateKey = (dateObj) => {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const createTimelineActions = (set, get) => ({
  loadTimelineData: async (date) => {
    const requestSeq = ++timelineLoadSeq;
    // Invalidate any in-flight summary from a previous date tab immediately.
    timelineSummarySeq += 1;
    set({
      timelineLoading: true,
      timelineError: null,
      timelineDate: date,
      timelineSummary: null,
      timelineSummaryLoading: false,
      timelineSummaryError: null,
    });
    try {
      const now = new Date();
      let startTimestamp;
      let endTimestamp;
      let cacheDateKey;

      if (date === 'yesterday') {
        const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        const startOfYesterday = new Date(
          yesterday.getFullYear(),
          yesterday.getMonth(),
          yesterday.getDate(),
        );
        const endOfYesterday = new Date(startOfYesterday.getTime() + 24 * 60 * 60 * 1000);
        startTimestamp = Math.floor(startOfYesterday.getTime() / 1000);
        endTimestamp = Math.floor(endOfYesterday.getTime() / 1000);
        cacheDateKey = formatLocalDateKey(startOfYesterday);
      } else {
        const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        startTimestamp = Math.floor(startOfDay.getTime() / 1000);
        endTimestamp = Math.floor(Date.now() / 1000);
        cacheDateKey = formatLocalDateKey(startOfDay);
      }

      const items = await invoke('get_items_by_date_range', {
        startTimestamp,
        endTimestamp,
      });

      if (requestSeq !== timelineLoadSeq) return;

      const normalizedItems = Array.isArray(items) ? items : [];
      set({ timelineItems: normalizedItems, timelineLoading: false });

      if (normalizedItems.length === 0) {
        set({ timelineSummary: null });
        return;
      }

      // Auto-generate AI summary if AI is enabled
      const { aiEnabled, timelineSummaryCache } = get();
      if (aiEnabled) {
        const cached = timelineSummaryCache[cacheDateKey];
        const currentNow = Date.now();
        const CACHE_DURATION = date === 'yesterday' ? Infinity : 30 * 60 * 1000;

        if (cached && typeof cached.summary === 'string' && cached.summary.trim() && (currentNow - cached.timestamp) < CACHE_DURATION) {
          set({ timelineSummary: cached.summary, timelineSummaryLoading: false, timelineSummaryError: null });
        } else {
          void get().generateTimelineSummary(normalizedItems, cacheDateKey);
        }
      }
    } catch (error) {
      if (requestSeq !== timelineLoadSeq) return;
      console.error('load timeline data failed:', error);
      set({ timelineError: String(error), timelineLoading: false });
    }
  },

  generateTimelineSummary: async (items, cacheDateKey) => {
    const summarySeq = ++timelineSummarySeq;
    set({ timelineSummary: null, timelineSummaryLoading: true, timelineSummaryError: null });
    try {
      const summary = await invoke('generate_timeline_summary', { items });
      if (summarySeq !== timelineSummarySeq) return;

      const normalizedSummary = typeof summary === 'string' ? summary.trim() : '';
      if (!normalizedSummary) {
        set({
          timelineSummary: null,
          timelineSummaryLoading: false,
          timelineSummaryError: 'Empty AI response',
        });
        return;
      }

      const now = Date.now();
      set((state) => ({
        timelineSummary: normalizedSummary,
        timelineSummaryLoading: false,
        timelineSummaryError: null,
        timelineSummaryCache: {
          ...state.timelineSummaryCache,
          [cacheDateKey]: { summary: normalizedSummary, timestamp: now },
        },
      }));
    } catch (error) {
      if (summarySeq !== timelineSummarySeq) return;
      console.error('generate timeline summary failed:', error);
      set({
        timelineSummary: null,
        timelineSummaryLoading: false,
        timelineSummaryError: String(error?.message || error || 'Unknown error'),
      });
    }
  },

  switchTimelineDate: (date) => {
    get().loadTimelineData(date);
  },
});
