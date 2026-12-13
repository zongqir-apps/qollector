export const INTERACTIVE_CONTROL_SELECTOR = [
  'button',
  'a[href]',
  'input',
  'textarea',
  'select',
  '[role="button"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[contenteditable="true"]',
].join(', ');

export function isEditableElement(target) {
  if (!target || typeof target !== 'object') return false;
  if (typeof HTMLElement !== 'undefined' && !(target instanceof HTMLElement)) return false;
  const tagName = target.tagName;
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return typeof target.closest === 'function' && Boolean(target.closest('[contenteditable="true"]'));
}

const MODAL_OVERLAY_SELECTOR = [
  '[data-modal-overlay="true"]',
  '.settings-overlay',
  '.edit-modal-overlay',
  '.share-modal-overlay',
  '.shortcut-help-overlay',
  '.quick-note-popover-portal',
  '.quick-tag-popover-portal',
  '.quick-note-overlay',
  '.history-context-menu',
  '.image-lightbox-overlay',
  '.tour-overlay',
  '.release-notes-overlay',
  '.lock-screen',
  '[role="dialog"][aria-modal="true"]',
].join(', ');

export function hasActiveModalOverlay() {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector(MODAL_OVERLAY_SELECTOR));
}

export function getOverlayPortalTarget() {
  if (typeof document === 'undefined') return null;
  return document.querySelector('.app') || document.body;
}
