import { buildItemDerivations } from './itemsIndex.js';
import { mergeUniqueById } from './historyListRuntime.js';

export const applyItemPatchToState = (state, itemId, patch, options = {}) => {
  if (!itemId || !patch || typeof patch !== 'object') return {};

  const shouldReorder = Boolean(options.reorder) && !state.isOrderLocked;
  const patchCandidate = (candidate) => (
    candidate?.id === itemId ? { ...candidate, ...patch } : candidate
  );

  const rawNextItems = (state.items || []).map(patchCandidate);
  const nextItems = shouldReorder ? mergeUniqueById([], rawNextItems) : rawNextItems;

  const nextCompareSourceItems = Array.isArray(state.compareSourceItems)
    ? state.compareSourceItems.map(patchCandidate)
    : state.compareSourceItems;

  const nextPreviewItem = state.previewItem?.id === itemId
    ? { ...state.previewItem, ...patch }
    : state.previewItem;

  const nextEditingItem = state.editingItem?.id === itemId
    ? { ...state.editingItem, ...patch }
    : state.editingItem;

  const nextShareModalItem = state.shareModalItem?.id === itemId
    ? { ...state.shareModalItem, ...patch }
    : state.shareModalItem;

  return {
    items: nextItems,
    ...buildItemDerivations(nextItems),
    compareSourceItems: nextCompareSourceItems,
    previewItem: nextPreviewItem,
    editingItem: nextEditingItem,
    shareModalItem: nextShareModalItem,
    itemsRevision: (state.itemsRevision || 0) + 1,
    ...(options.extraState || {}),
  };
};

export const applyItemPatchesToState = (state, patchesById, options = {}) => {
  if (!(patchesById instanceof Map) || patchesById.size === 0) return {};

  const shouldReorder = Boolean(options.reorder) && !state.isOrderLocked;
  const patchCandidate = (candidate) => {
    const patch = candidate?.id ? patchesById.get(candidate.id) : null;
    return patch ? { ...candidate, ...patch } : candidate;
  };

  const rawNextItems = (state.items || []).map(patchCandidate);
  const nextItems = shouldReorder ? mergeUniqueById([], rawNextItems) : rawNextItems;

  const nextCompareSourceItems = Array.isArray(state.compareSourceItems)
    ? state.compareSourceItems.map(patchCandidate)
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
    items: nextItems,
    ...buildItemDerivations(nextItems),
    compareSourceItems: nextCompareSourceItems,
    previewItem: nextPreviewItem,
    editingItem: nextEditingItem,
    shareModalItem: nextShareModalItem,
    itemsRevision: (state.itemsRevision || 0) + 1,
    ...(options.extraState || {}),
  };
};

export const applyItemDeletionToState = (state, deletedIdsInput) => {
  const deletedIds = Array.isArray(deletedIdsInput)
    ? deletedIdsInput.filter(Boolean)
    : (deletedIdsInput ? [deletedIdsInput] : []);
  if (deletedIds.length === 0) return {};

  const deletedIdSet = new Set(deletedIds);
  const nextItems = (state.items || []).filter((candidate) => !deletedIdSet.has(candidate.id));
  const deletedActivePreview = Boolean(state.previewItem?.id && deletedIdSet.has(state.previewItem.id));
  const nextCompareCandidates = (state.compareCandidateIds || []).filter((id) => !deletedIdSet.has(id));
  const nextCompareItems = (state.compareItemIds || []).filter((id) => !deletedIdSet.has(id));
  const nextCompareSourceItems = Array.isArray(state.compareSourceItems)
    ? state.compareSourceItems.filter((candidate) => !deletedIdSet.has(candidate?.id))
    : state.compareSourceItems;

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

  return {
    items: nextItems,
    ...buildItemDerivations(nextItems),
    selectedItemIds: (state.selectedItemIds || []).filter((id) => !deletedIdSet.has(id)),
    deletedItemIds: Array.from(new Set([...(state.deletedItemIds || []).slice(-199), ...deletedIds])),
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
    itemsRevision: (state.itemsRevision || 0) + 1,
  };
};
