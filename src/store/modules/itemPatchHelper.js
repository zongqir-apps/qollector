import { buildItemDerivations } from './itemsIndex.js';
import { persistHistoryStreamEnabled } from './historyStreamVisibility.js';

const sortByUpdatedAtDesc = (items) => (
  [...items].sort((a, b) => {
    const timeDiff = Number(b?.updated_at || 0) - Number(a?.updated_at || 0);
    if (timeDiff !== 0) return timeDiff;
    return String(b?.id || '').localeCompare(String(a?.id || ''));
  })
);

export const applyItemPatchesToState = (state, patchesById, options = {}) => {
  if (!(patchesById instanceof Map) || patchesById.size === 0) return {};

  const shouldReorder = Boolean(options.reorder) && !state.isOrderLocked;
  const existingItems = Array.isArray(state.items) ? state.items : [];
  let anyItemInListMatched = false;

  const rawNextItems = existingItems.map((candidate) => {
    const patch = candidate?.id ? patchesById.get(candidate.id) : null;
    if (!patch) return candidate;
    anyItemInListMatched = true;
    return { ...candidate, ...patch };
  });

  const listUpdates = anyItemInListMatched
    ? (() => {
      const nextItems = shouldReorder ? sortByUpdatedAtDesc(rawNextItems) : rawNextItems;
      return {
        items: nextItems,
        ...buildItemDerivations(nextItems),
      };
    })()
    : {};

  let compareSourceChanged = false;
  const nextCompareSourceItems = Array.isArray(state.compareSourceItems)
    ? state.compareSourceItems.map((candidate) => {
      const patch = candidate?.id ? patchesById.get(candidate.id) : null;
      if (!patch) return candidate;
      compareSourceChanged = true;
      return { ...candidate, ...patch };
    })
    : state.compareSourceItems;

  const previewPatch = state.previewItem?.id ? patchesById.get(state.previewItem.id) : null;
  const nextPreviewItem = previewPatch
    ? { ...state.previewItem, ...previewPatch }
    : state.previewItem;

  const editingPatch = state.editingItem?.id ? patchesById.get(state.editingItem.id) : null;
  const nextEditingItem = editingPatch
    ? { ...state.editingItem, ...editingPatch }
    : state.editingItem;

  const sharePatch = state.shareModalItem?.id ? patchesById.get(state.shareModalItem.id) : null;
  const nextShareModalItem = sharePatch
    ? { ...state.shareModalItem, ...sharePatch }
    : state.shareModalItem;

  return {
    ...listUpdates,
    ...(compareSourceChanged ? { compareSourceItems: nextCompareSourceItems } : {}),
    ...(previewPatch ? { previewItem: nextPreviewItem } : {}),
    ...(editingPatch ? { editingItem: nextEditingItem } : {}),
    ...(sharePatch ? { shareModalItem: nextShareModalItem } : {}),
    itemsRevision: (state.itemsRevision || 0) + 1,
    ...(options.extraState || {}),
  };
};

export const applyItemPatchToState = (state, itemId, patch, options = {}) => {
  if (!itemId || !patch || typeof patch !== 'object') return {};
  return applyItemPatchesToState(state, new Map([[itemId, patch]]), options);
};

export const applyItemDeletionToState = (state, deletedIdsInput) => {
  const deletedIds = Array.isArray(deletedIdsInput)
    ? deletedIdsInput.filter(Boolean)
    : (deletedIdsInput ? [deletedIdsInput] : []);
  if (deletedIds.length === 0) return {};

  const deletedIdSet = new Set(deletedIds);
  const existingItems = Array.isArray(state.items) ? state.items : [];
  const nextItems = existingItems.filter((candidate) => !deletedIdSet.has(candidate.id));
  const deletedActivePreview = Boolean(state.previewItem?.id && deletedIdSet.has(state.previewItem.id));
  const nextCompareCandidates = (state.compareCandidateIds || []).filter((id) => !deletedIdSet.has(id));
  let nextCompareItems = (state.compareItemIds || []).filter((id) => !deletedIdSet.has(id));
  const nextCompareSourceItems = Array.isArray(state.compareSourceItems)
    ? state.compareSourceItems.filter((candidate) => !deletedIdSet.has(candidate?.id))
    : state.compareSourceItems;

  // If a compared item was deleted while >= 2 candidates remain, promote the remaining candidates
  // instead of abruptly kicking the user out of Compare view.
  if (nextCompareItems.length < 2 && nextCompareCandidates.length >= 2) {
    nextCompareItems = nextCompareCandidates.slice(0, 2);
  }

  const compareInvalidated = nextCompareItems.length < 2;
  const shouldReturnToCompare = (
    deletedActivePreview
    && state.panelMode === 'preview'
    && state.previewReturnMode === 'compare'
    && !compareInvalidated
  );
  const shouldClearToIdle = (
    (deletedActivePreview && !shouldReturnToCompare)
    || (state.panelMode === 'compare' && compareInvalidated)
  );

  const deletedEditingItem = Boolean(state.editingItem?.id && deletedIdSet.has(state.editingItem.id));
  const deletedShareItem = Boolean(state.shareModalItem?.id && deletedIdSet.has(state.shareModalItem.id));
  const deletedEditingNote = Boolean(state.editingNoteId && deletedIdSet.has(state.editingNoteId));
  const deletedAddingTag = Boolean(state.addingTagItemId && deletedIdSet.has(state.addingTagItemId));
  const deletedCopiedItem = Boolean(state.copiedItemId && deletedIdSet.has(state.copiedItemId));
  const currentGeneratingIds = Array.isArray(state.generatingAiIds) ? state.generatingAiIds : [];
  const nextGeneratingIds = currentGeneratingIds.filter((id) => !deletedIdSet.has(id));
  const deletedGeneratingAI = Boolean(
    (state.generatingAI && deletedIdSet.has(state.generatingAI))
    || nextGeneratingIds.length !== currentGeneratingIds.length,
  );
  const currentOcrIds = Array.isArray(state.ocrProcessingIds) ? state.ocrProcessingIds : [];
  const nextOcrIds = currentOcrIds.filter((id) => !deletedIdSet.has(id));
  const deletedOcrProcessing = Boolean(
    (state.ocrProcessing && deletedIdSet.has(state.ocrProcessing))
    || nextOcrIds.length !== currentOcrIds.length,
  );

  if (shouldClearToIdle && state.historyStreamEnabled === false) {
    persistHistoryStreamEnabled(true);
  }

  const panelUpdates = shouldReturnToCompare
    ? {
      panelMode: 'compare',
      previewItem: null,
      previewReturnMode: 'preview',
      compareCandidateIds: nextCompareCandidates,
      compareItemIds: nextCompareItems,
      compareSourceItems: nextCompareSourceItems,
    }
    : shouldClearToIdle
      ? {
        panelMode: 'idle',
        previewItem: null,
        previewReturnMode: 'preview',
        historyStreamEnabled: true,
        ...(state.previewReturnViewMode === 'left' ? { rightPanelEnabled: false } : {}),
        compareCandidateIds: [],
        compareItemIds: [],
        compareSourceItems: [],
      }
      : {
        panelMode: state.panelMode,
        previewItem: state.previewItem,
        previewReturnMode: compareInvalidated ? 'preview' : state.previewReturnMode,
        compareCandidateIds: compareInvalidated ? [] : nextCompareCandidates,
        compareItemIds: compareInvalidated ? [] : nextCompareItems,
        compareSourceItems: compareInvalidated ? [] : nextCompareSourceItems,
      };

  const mergedDeletedIds = Array.from(new Set([...(state.deletedItemIds || []), ...deletedIds]));
  const cappedDeletedIds = mergedDeletedIds.length > 500
    ? mergedDeletedIds.slice(-500)
    : mergedDeletedIds;

  const currentFocusedIndex = typeof state.focusedIndex === 'number' ? state.focusedIndex : -1;
  const nextFocusedIndex = nextItems.length === 0
    ? -1
    : (currentFocusedIndex >= nextItems.length ? nextItems.length - 1 : currentFocusedIndex);

  return {
    items: nextItems,
    ...buildItemDerivations(nextItems),
    selectedItemIds: (state.selectedItemIds || []).filter((id) => !deletedIdSet.has(id)),
    deletedItemIds: cappedDeletedIds,
    focusedIndex: nextFocusedIndex,
    ...panelUpdates,
    ...(deletedEditingItem ? {
      showEditModal: false,
      editingItem: null,
      editModalInitialFocus: null,
    } : {}),
    ...(deletedShareItem ? {
      shareModalItem: null,
      shareResult: null,
      shareLoading: false,
      shareError: null,
      sharePendingConfirm: false,
      sharePendingData: null,
      shareConfig: null,
    } : {}),
    ...(deletedEditingNote ? { editingNoteId: null, editNote: '' } : {}),
    ...(deletedAddingTag ? { addingTagItemId: null, newTagInput: '' } : {}),
    ...(deletedCopiedItem ? {
      copiedItemId: null,
      copyFeedbackSource: null,
      lastCopyWasAutoPaste: false,
    } : {}),
    ...(deletedGeneratingAI ? {
      generatingAiIds: nextGeneratingIds,
      generatingAI: nextGeneratingIds[nextGeneratingIds.length - 1] || null,
    } : {}),
    ...(deletedOcrProcessing ? {
      ocrProcessingIds: nextOcrIds,
      ocrProcessing: nextOcrIds[nextOcrIds.length - 1] || null,
    } : {}),
    itemsRevision: (state.itemsRevision || 0) + 1,
  };
};
