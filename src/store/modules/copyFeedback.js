const COPY_FEEDBACK_SOURCES = new Set([
  'history',
  'preview',
  'compare',
  'collection',
  'global',
]);

let copyFeedbackTimer = null;

export const clearCopyFeedbackTimer = () => {
  if (copyFeedbackTimer != null) {
    clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = null;
  }
};

export const normalizeCopyFeedbackSource = (source) => {
  if (typeof source !== 'string') return 'global';
  const normalized = source.trim().toLowerCase();
  return COPY_FEEDBACK_SOURCES.has(normalized) ? normalized : 'global';
};

export const pushCopyFeedback = (
  set,
  {
    itemId,
    source = 'global',
    autoPaste = false,
    autoPasteReason = null,
    autoPasteTarget = null,
    clearAfterMs = 1000,
    extraState = {},
  },
) => {
  const feedbackSource = normalizeCopyFeedbackSource(source);
  let feedbackToken = null;

  clearCopyFeedbackTimer();

  set((state) => {
    feedbackToken = state.copyFeedbackToken + 1;
    const resolvedExtraState = typeof extraState === 'function'
      ? (extraState(state) || {})
      : (extraState || {});
    return {
      ...resolvedExtraState,
      copiedItemId: itemId,
      copyFeedbackSource: feedbackSource,
      copyFeedbackToken: feedbackToken,
      lastCopyWasAutoPaste: Boolean(autoPaste),
      lastAutoPasteReason: autoPaste ? null : (autoPasteReason || null),
      lastAutoPasteTarget: autoPaste ? null : (autoPasteTarget || null),
      lastCopyFailureReason: null,
    };
  });

  if (clearAfterMs > 0) {
    copyFeedbackTimer = setTimeout(() => {
      copyFeedbackTimer = null;
      set((state) => {
        if (state.copyFeedbackToken !== feedbackToken) return {};
        return {
          copiedItemId: null,
          copyFeedbackSource: null,
          lastCopyWasAutoPaste: false,
          lastAutoPasteReason: null,
          lastAutoPasteTarget: null,
        };
      });
    }, clearAfterMs);
  }

  return feedbackToken;
};
