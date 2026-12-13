import { invoke } from '@tauri-apps/api/core';
import { fetchItemByIdResult } from './itemHydration.js';
import { applyItemDeletionToState, applyItemPatchToState } from './itemPatchHelper.js';

const itemMutationQueues = new Map();

/**
 * Serialize async mutations targeting the same item ID so rapid edits
 * (e.g. toggling two tags or editing note + background) never suffer lost-update races.
 */
export const enqueueItemMutation = (itemId, task) => {
  if (!itemId) return Promise.resolve().then(task);
  const prev = itemMutationQueues.get(itemId) || Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const cleanup = next
    .catch(() => undefined)
    .finally(() => {
      if (itemMutationQueues.get(itemId) === cleanup) {
        itemMutationQueues.delete(itemId);
      }
    });
  itemMutationQueues.set(itemId, cleanup);
  return next;
};

/**
 * Authoritative per-item read-modify-write helper:
 * 1. Serializes concurrent updates per itemId.
 * 2. Fetches latest DB row via `get_item_by_id`; if confirmed deleted (`ok: true, item: null`),
 *    prunes it from Zustand and throws instead of silently succeeding on 0 rows.
 * 3. Persists via `update_item` and atomically patches Zustand projections.
 */
export const mutateItemSerialized = async ({
  itemId,
  fallbackItem = null,
  get,
  set,
  mutate,
  reorder = true,
  buildExtraState = null,
}) => {
  if (!itemId) {
    throw new Error('Missing item id for mutation');
  }

  const startLockEpoch = typeof get === 'function' ? get()?.lockEpoch : undefined;
  const isLockStillValid = () => {
    if (typeof get !== 'function') return true;
    const latest = get();
    if (!latest) return true;
    if (latest.isLocked && latest.hasPassword) return false;
    if (startLockEpoch !== undefined && latest.lockEpoch !== startLockEpoch) return false;
    return true;
  };

  return enqueueItemMutation(itemId, async () => {
    if (!isLockStillValid()) {
      throw new Error('Application locked');
    }
    const storeState = typeof get === 'function' ? get() : null;
    const latestInStore = storeState?.itemsById?.get(itemId)
      || storeState?.items?.find((candidate) => candidate.id === itemId)
      || fallbackItem;

    const fetched = await fetchItemByIdResult(itemId);
    if (!isLockStillValid()) {
      throw new Error('Application locked');
    }
    if (fetched.ok && !fetched.item) {
      // Row confirmed deleted in SQLite: prune stale copy from store instead of writing to a ghost row.
      if (typeof set === 'function') {
        set((state) => applyItemDeletionToState(state, itemId));
      }
      throw new Error(`Item not found: ${itemId}`);
    }

    const baseItem = fetched.item || latestInStore;
    if (!baseItem?.id) {
      throw new Error(`Item not found: ${itemId}`);
    }

    const mutationResult = await mutate(baseItem);
    if (!isLockStillValid()) {
      throw new Error('Application locked');
    }
    if (!mutationResult || mutationResult.changed === false) {
      if (typeof buildExtraState === 'function' && typeof set === 'function') {
        set((state) => buildExtraState(state, baseItem, mutationResult) || {});
      }
      return mutationResult;
    }

    const { updatedItem, statePatch } = mutationResult;
    await invoke('update_item', { item: updatedItem });
    if (!isLockStillValid()) {
      return mutationResult;
    }

    if (typeof set === 'function') {
      set((state) => applyItemPatchToState(state, itemId, statePatch, {
        reorder,
        extraState: typeof buildExtraState === 'function'
          ? (buildExtraState(state, updatedItem, mutationResult) || {})
          : {},
      }));
    }

    return mutationResult;
  });
};
