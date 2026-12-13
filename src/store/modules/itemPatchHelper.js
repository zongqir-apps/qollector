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

  return {
    items: nextItems,
    ...buildItemDerivations(nextItems),
    compareSourceItems: nextCompareSourceItems,
    previewItem: nextPreviewItem,
    editingItem: nextEditingItem,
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

  return {
    items: nextItems,
    ...buildItemDerivations(nextItems),
    compareSourceItems: nextCompareSourceItems,
    previewItem: nextPreviewItem,
    editingItem: nextEditingItem,
    itemsRevision: (state.itemsRevision || 0) + 1,
    ...(options.extraState || {}),
  };
};
