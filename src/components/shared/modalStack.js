const activeLayers = [];
let nextLayerSeq = 1;
let listenerAttached = false;

const getTopLayer = () => {
  if (activeLayers.length === 0) return null;
  let top = activeLayers[0];
  for (let i = 1; i < activeLayers.length; i += 1) {
    const candidate = activeLayers[i];
    if (candidate.priority >= top.priority) {
      top = candidate;
    }
  }
  return top;
};

const handleStackKeyDown = (event) => {
  if (activeLayers.length === 0) return;
  if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) {
    return;
  }
  if (event.key !== 'Escape') return;

  const topLayer = getTopLayer();
  if (!topLayer) return;

  // Always trap Escape at the modal layer so lower modals, panels, or lists never receive it.
  event.preventDefault();
  event.stopPropagation();

  const dismissible = typeof topLayer.canDismiss === 'function'
    ? Boolean(topLayer.canDismiss())
    : topLayer.canDismiss !== false;

  if (dismissible && typeof topLayer.onDismiss === 'function') {
    topLayer.onDismiss(event);
  }
};

const ensureListener = () => {
  if (listenerAttached || typeof window === 'undefined') return;
  window.addEventListener('keydown', handleStackKeyDown, true);
  listenerAttached = true;
};

const detachListenerIfEmpty = () => {
  if (!listenerAttached || activeLayers.length > 0 || typeof window === 'undefined') return;
  window.removeEventListener('keydown', handleStackKeyDown, true);
  listenerAttached = false;
};

/**
 * Registers a modal layer onto the shared LIFO Escape stack.
 * Higher `priority` layers sit above lower ones; equal priority resolves LIFO.
 * @param {{ onDismiss?: (event?: any) => void, canDismiss?: boolean | (() => boolean), priority?: number }} [options]
 */
export const registerModalLayer = ({ onDismiss = undefined, canDismiss = true, priority = 0 } = {}) => {
  const entry = {
    id: nextLayerSeq++,
    priority: Number.isFinite(priority) ? priority : 0,
    onDismiss,
    canDismiss,
  };
  activeLayers.push(entry);
  ensureListener();

  return {
    id: entry.id,
    /** @param {{ onDismiss?: (event?: any) => void, canDismiss?: boolean | (() => boolean), priority?: number }} [patch] */
    update: (patch = {}) => {
      if ('onDismiss' in patch) entry.onDismiss = patch.onDismiss;
      if ('canDismiss' in patch) entry.canDismiss = patch.canDismiss;
      if ('priority' in patch && Number.isFinite(patch.priority)) {
        entry.priority = patch.priority;
      }
    },
    unregister: () => {
      const idx = activeLayers.indexOf(entry);
      if (idx >= 0) {
        activeLayers.splice(idx, 1);
      }
      detachListenerIfEmpty();
    },
  };
};

export const isTopModalLayer = (layerId) => getTopLayer()?.id === layerId;

export const hasActiveModalLayer = () => activeLayers.length > 0;

export const getActiveModalLayerCount = () => activeLayers.length;

export const dispatchModalEscapeForTest = (event) => {
  handleStackKeyDown(event);
};
