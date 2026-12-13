export function isEditableElement(target) {
  if (!(target instanceof HTMLElement)) return false;
  const tagName = target.tagName;
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

const MODAL_OVERLAY_SELECTOR = [
  '[data-modal-overlay="true"]',
  '.settings-overlay',
  '.edit-modal-overlay',
  '.edit-modal-mini-fullscreen',
  '.quick-add-floating',
  '.share-modal-overlay',
  '.shortcut-help-overlay',
  '.quick-note-popover-portal',
  '.quick-tag-popover-portal',
  '.quick-note-overlay',
  '.tour-overlay',
  '.release-notes-overlay',
  '.lock-screen',
  '[role="dialog"]',
].join(', ');

export function hasActiveModalOverlay() {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector(MODAL_OVERLAY_SELECTOR));
}
