import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, X } from 'lucide-react';
import { detectClientPlatform } from '../../store/modules/platformSupport';

function NoteDisplay({
  item, editingNoteId, editNote, onEditNoteChange,
  onStartEditNote, onSaveNote, onCancelNoteEdit,
  variant = 'default',
  focusMode = false,
  onPreviewStateChange = undefined,
}) {
  const { t } = useTranslation();
  const noteTextRef = useRef(null);
  const currentItemId = item?.id ?? null;
  const noteIdentityKey = currentItemId ? `${currentItemId}\u0000${item?.user_note ?? ''}` : '';
  const [expandedNoteKey, setExpandedNoteKey] = useState(null);
  const [overflowMeasure, setOverflowMeasure] = useState({
    key: '',
    canExpand: false,
    hasExpandedOverflow: false,
  });

  const isExpanded = Boolean(noteIdentityKey && expandedNoteKey === noteIdentityKey);
  const canMeasureOverflow = variant === 'preview' && editingNoteId !== currentItemId && Boolean(item?.user_note);
  const overflowMeasureKey = canMeasureOverflow
    ? `${noteIdentityKey}:${isExpanded ? '1' : '0'}`
    : '';
  const canExpand = canMeasureOverflow && overflowMeasure.key === overflowMeasureKey
    ? overflowMeasure.canExpand
    : false;
  const hasExpandedOverflow = canMeasureOverflow && overflowMeasure.key === overflowMeasureKey
    ? overflowMeasure.hasExpandedOverflow
    : false;

  useEffect(() => {
    if (typeof onPreviewStateChange === 'function') {
      onPreviewStateChange({
        isExpanded,
        canExpand,
        hasExpandedOverflow,
      });
    }
  }, [canExpand, hasExpandedOverflow, isExpanded, onPreviewStateChange]);

  useLayoutEffect(() => {
    if (!canMeasureOverflow) return undefined;

    const element = noteTextRef.current;
    if (!element) return undefined;

    let rafId = 0;
    const checkOverflow = () => {
      rafId = 0;
      const hasOverflow = element.scrollHeight - element.clientHeight > 2;
      setOverflowMeasure((prev) => {
        const nextCanExpand = isExpanded ? true : hasOverflow;
        const nextHasExpandedOverflow = isExpanded ? hasOverflow : false;
        if (
          prev.key === overflowMeasureKey
          && prev.canExpand === nextCanExpand
          && prev.hasExpandedOverflow === nextHasExpandedOverflow
        ) {
          return prev;
        }
        return {
          key: overflowMeasureKey,
          canExpand: nextCanExpand,
          hasExpandedOverflow: nextHasExpandedOverflow,
        };
      });
    };

    const scheduleCheck = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(checkOverflow);
    };

    scheduleCheck();

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
      };
    }
    const observer = new ResizeObserver(scheduleCheck);
    observer.observe(element);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [canMeasureOverflow, overflowMeasureKey, isExpanded]);

  const textareaRef = useRef(null);

  useEffect(() => {
    if (editingNoteId === item?.id && textareaRef.current) {
      textareaRef.current.focus({ preventScroll: true });
      const len = textareaRef.current.value.length;
      textareaRef.current.setSelectionRange(len, len);
    }
  }, [editingNoteId, item?.id]);

  if (editingNoteId === item.id) {
    const isMac = detectClientPlatform() === 'macos';
    return (
      <div className={`note-edit-bar ${variant === 'preview' ? 'note-edit-bar--preview' : ''}`} onClick={(e) => e.stopPropagation()}>
        <textarea
          ref={textareaRef}
          value={editNote}
          onChange={(e) => onEditNoteChange(e.target.value)}
          className="note-edit-input"
          rows={variant === 'preview' ? 6 : 2}
          placeholder={variant === 'preview' ? t('edit.noteContentPlaceholder', '输入备注内容...') : t('edit.notePlaceholder')}
          onKeyDown={(e) => {
            if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              e.stopPropagation();
              onSaveNote(item);
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              e.preventDefault();
              onCancelNoteEdit();
            }
          }}
        />
        <div className="note-edit-footer">
          <span className="note-edit-hint">
            {variant === 'preview'
              ? `${isMac ? '⌘+Enter' : 'Ctrl+Enter'} ${t('common.save')} · Esc ${t('common.cancel')}`
              : (isMac ? '⌘+Enter' : 'Ctrl+Enter')}
          </span>
          <div className="note-edit-actions">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCancelNoteEdit();
              }}
              className={`note-btn-cancel ${variant === 'preview' ? 'note-btn-cancel--preview' : ''}`}
              title={t('item.cancelNote')}
              aria-label={t('item.cancelNote')}
            >
              {variant === 'preview' ? (
                <span>{t('common.cancel')}</span>
              ) : (
                <X size={12} />
              )}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSaveNote(item);
              }}
              className={`note-btn-save ${variant === 'preview' ? 'note-btn-save--preview' : ''}`}
              title={t('item.saveNote')}
              aria-label={t('item.saveNote')}
            >
              <Check size={variant === 'preview' ? 14 : 12} />
              {variant === 'preview' && <span>{t('common.save')}</span>}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (item.user_note) {
    if (variant === 'preview') {
      return (
        <div className={`note-display-bar note-display-bar--preview ${focusMode ? 'is-focus-mode' : ''}`}>
          <div className="note-display-content note-display-content--preview">
            <span
              ref={noteTextRef}
              className={`note-text ${isExpanded ? 'is-expanded' : 'is-collapsed'}`}
            >
              {item.user_note}
            </span>
          </div>
          <div className={`note-display-actions ${focusMode ? 'note-display-actions--focus' : ''}`}>
            {canExpand && (
              <button
                type="button"
                className="note-toggle-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  setExpandedNoteKey((current) => (current === noteIdentityKey ? null : noteIdentityKey));
                }}
              >
                {isExpanded ? t('item.collapse') : t('item.expand')}
              </button>
            )}
            <button
              type="button"
              className="note-toggle-btn"
              onClick={(event) => {
                event.stopPropagation();
                onStartEditNote(item);
              }}
              title={t('item.clickToEditNote')}
            >
              {t('item.editNote')}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div
        className="note-display-bar"
        onClick={(event) => {
          event.stopPropagation();
          onStartEditNote(item);
        }}
        title={t('item.clickToEditNote')}
      >
        <span className="note-text">{item.user_note}</span>
      </div>
    );
  }

  return null;
}

export default memo(NoteDisplay);
