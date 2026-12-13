import { useEffect } from 'react';
import { hasActiveModalOverlay, isEditableElement } from '../../../utils/domHelpers';

/**
 * Preview panel keyboard shortcuts (Ctrl+A select preview, Ctrl+T quick tag,
 * F2 quick note, Escape to exit AI assistant or preview).
 * Strictly scopes shortcuts to the preview panel when the left history stream is
 * simultaneously visible so HistoryStream retains Ctrl+A / F2 / Ctrl+T when body is focused.
 *
 * @param {{
 *   panelRef: { current: HTMLElement | null },
 *   item: any,
 *   historyStreamEnabled: boolean,
 *   historyTagShortcutEnabled: boolean,
 *   isEditingContent: boolean,
 *   isNoteEditing: boolean,
 *   addingTagItemId: string | null,
 *   selectedItemCount: number,
 *   lightboxSrc: string | null,
 *   showAIAssistant: boolean,
 *   setShowAIAssistant: (next: boolean) => void,
 *   selectPreviewContent: () => boolean,
 *   startAddTag: (item: any) => void,
 *   startEditNote: (item: any) => void,
 *   backFromPreview: () => void,
 * }} options
 */
export function usePreviewKeyboardShortcuts({
  panelRef,
  item,
  historyStreamEnabled,
  historyTagShortcutEnabled,
  isEditingContent,
  isNoteEditing,
  addingTagItemId,
  selectedItemCount,
  lightboxSrc,
  showAIAssistant,
  setShowAIAssistant,
  selectPreviewContent,
  startAddTag,
  startEditNote,
  backFromPreview,
}) {
  useEffect(() => {
    const isWithinPanelScope = (e) => {
      const panelEl = panelRef.current;
      if (!panelEl || panelEl.offsetParent === null) return false;
      const target = e.target;
      const activeElement = document.activeElement;
      const targetInsidePanel = target instanceof Node && panelEl.contains(target);
      const activeInsidePanel = activeElement instanceof Node && panelEl.contains(activeElement);
      if (targetInsidePanel || activeInsidePanel) return true;
      // Only claim document.body shortcuts when preview is the sole visible pane.
      if (!historyStreamEnabled) {
        return target === document.body || target === document.documentElement;
      }
      return false;
    };

    const handleCaptureKeyDown = (e) => {
      if (e.isComposing || e.nativeEvent?.isComposing) return;
      if (hasActiveModalOverlay()) return;
      if (isEditingContent || isEditableElement(e.target)) return;

      const lowerKey = e.key.toLowerCase();

      // Ctrl/Cmd + A: select preview content
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && lowerKey === 'a') {
        if (!isWithinPanelScope(e)) return;
        if (selectPreviewContent()) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      // Ctrl/Cmd + T: quick add tag
      if (historyTagShortcutEnabled && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && lowerKey === 't') {
        if (selectedItemCount > 0 || !item?.id) return;
        if (!isWithinPanelScope(e)) return;
        e.preventDefault();
        e.stopPropagation();

        if (addingTagItemId !== item.id) {
          startAddTag(item);
          return;
        }
        const inputEl = panelRef.current?.querySelector('.preview-tags-section .add-tag-input');
        if (inputEl instanceof HTMLInputElement) {
          inputEl.focus();
          inputEl.select();
        }
        return;
      }

      // F2: quick edit note
      if (e.key === 'F2') {
        if (!item?.id) return;
        if (!isWithinPanelScope(e)) return;
        e.preventDefault();
        e.stopPropagation();
        if (showAIAssistant) setShowAIAssistant(false);
        startEditNote(item);
      }
    };

    window.addEventListener('keydown', handleCaptureKeyDown, true);
    return () => window.removeEventListener('keydown', handleCaptureKeyDown, true);
  }, [
    panelRef,
    item,
    historyStreamEnabled,
    historyTagShortcutEnabled,
    isEditingContent,
    addingTagItemId,
    selectedItemCount,
    showAIAssistant,
    setShowAIAssistant,
    selectPreviewContent,
    startAddTag,
    startEditNote,
  ]);

  useEffect(() => {
    const handleGlobalEscape = (e) => {
      if (e.defaultPrevented || e.key !== 'Escape') return;
      if (e.isComposing || e.nativeEvent?.isComposing) return;
      if (hasActiveModalOverlay()) return;
      if (isEditableElement(e.target)) return;
      if (lightboxSrc) return;
      if (isEditingContent || isNoteEditing || addingTagItemId === item?.id) return;

      const panelEl = panelRef.current;
      if (!panelEl || panelEl.offsetParent === null) return;

      if (showAIAssistant) {
        e.preventDefault();
        e.stopPropagation();
        setShowAIAssistant(false);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      backFromPreview();
    };

    window.addEventListener('keydown', handleGlobalEscape);
    return () => window.removeEventListener('keydown', handleGlobalEscape);
  }, [
    panelRef,
    lightboxSrc,
    isEditingContent,
    isNoteEditing,
    addingTagItemId,
    item?.id,
    showAIAssistant,
    setShowAIAssistant,
    backFromPreview,
  ]);
}

export default usePreviewKeyboardShortcuts;
