import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Tag } from 'lucide-react';
import useAppStore from './store/useAppStore';
import { getImageThumbnail } from './utils/imageHelpers';
import { getTags, hasReservedTagPrefix, parseSystemTag } from './utils/tagHelpers';
import useRankedTagSuggestions from './hooks/useRankedTagSuggestions';
import useIsMounted from './components/hooks/useIsMounted';
import useModalLayer from './components/hooks/useModalLayer';
import './EditModal.css';

const serializeTags = (list) => JSON.stringify(Array.isArray(list) ? list : []);

function EditModal({ item, initialFocus, isMiniMode, onSave, onCancel }) {
  const { t } = useTranslation();
  const [content, setContent] = useState('');
  const [note, setNote] = useState('');
  const [tags, setTags] = useState([]);
  const [newTag, setNewTag] = useState('');
  const [isTagInputFocused, setIsTagInputFocused] = useState(false);
  const [activeTagSuggestionIndex, setActiveTagSuggestionIndex] = useState(-1);
  const [savePending, setSavePending] = useState(false);
  const [isContentDirty, setIsContentDirty] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [tagFeedback, setTagFeedback] = useState('');
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);

  const dialogRef = useRef(null);
  const noteEditorRef = useRef(null);
  const noteFieldRef = useRef(null);
  const modalBodyRef = useRef(null);
  const tagSuggestionsRef = useRef(null);
  const contentEditorRef = useRef(null);
  const blurTimerRef = useRef(null);
  const mountedRef = useIsMounted();
  const items = useAppStore((s) => s.items);

  useEffect(() => () => {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
  }, []);

  const itemId = item?.id ?? null;
  const itemContent = item?.content ?? '';
  const itemContentTruncated = Boolean(item?.content_truncated);
  const itemNote = item?.user_note ?? '';
  const itemTags = item?.tags ?? null;
  const nextInitKey = `edit:${itemId || ''}`;
  const [syncedInitKey, setSyncedInitKey] = useState(null);

  if (syncedInitKey !== nextInitKey) {
    setSyncedInitKey(nextInitKey);
    setIsContentDirty(false);
    setSaveError('');
    setTagFeedback('');
    setConfirmingDiscard(false);
    if (itemId) {
      setContent(itemContent);
      setNote(itemNote);
      setTags(getTags(itemTags));
    } else {
      setContent('');
      setNote('');
      setTags([]);
    }
    setNewTag('');
    setIsTagInputFocused(false);
    setActiveTagSuggestionIndex(-1);
  } else if (
    itemId
    && !itemContentTruncated
    && !isContentDirty
    && content !== itemContent
  ) {
    // When async hydration finishes for the SAME item, populate full content ONLY
    // without clobbering user-typed notes, tags, or already-edited content.
    setContent(itemContent);
  }

  const initialTagsSerialized = useMemo(() => serializeTags(getTags(itemTags)), [itemTags]);
  const isDirty = Boolean(
    itemId && (
      (isContentDirty && content !== itemContent)
      || note !== itemNote
      || serializeTags(tags) !== initialTagsSerialized
      || newTag.trim().length > 0
    ),
  );

  const itemType = item?.type_ ?? null;

  useEffect(() => {
    if (!itemId) return undefined;
    const timer = setTimeout(() => {
      if (initialFocus === 'note' || itemType === 'image') {
        noteEditorRef.current?.focus();
        noteFieldRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else {
        contentEditorRef.current?.focus();
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [initialFocus, itemId, itemType]);

  const filteredTagSuggestions = useRankedTagSuggestions(items, tags, newTag, 8);

  const effectiveActiveTagSuggestionIndex = (isTagInputFocused && filteredTagSuggestions.length > 0)
    ? (activeTagSuggestionIndex >= filteredTagSuggestions.length
      ? filteredTagSuggestions.length - 1
      : activeTagSuggestionIndex)
    : -1;

  const activeTagSuggestion = effectiveActiveTagSuggestionIndex >= 0
    ? filteredTagSuggestions[effectiveActiveTagSuggestionIndex] || null
    : null;

  useEffect(() => {
    if (!isTagInputFocused || effectiveActiveTagSuggestionIndex < 0) return;
    const activeItem = tagSuggestionsRef.current?.querySelector(
      `[data-suggestion-index="${effectiveActiveTagSuggestionIndex}"]`,
    );
    activeItem?.scrollIntoView?.({ block: 'nearest' });
  }, [isTagInputFocused, effectiveActiveTagSuggestionIndex]);

  const commitTag = useCallback((value) => {
    const normalized = String(value || '').trim();
    if (!normalized) {
      setTagFeedback('');
      return false;
    }
    if (hasReservedTagPrefix(normalized)) {
      setTagFeedback(t('editModal.tagReserved'));
      return false;
    }

    const exists = tags.some((tag) => String(tag).trim().toLowerCase() === normalized.toLowerCase());
    if (exists) {
      setTagFeedback(t('editModal.tagDuplicate'));
      return false;
    }

    setTags((prev) => [...prev, normalized]);
    setNewTag('');
    setTagFeedback('');
    setConfirmingDiscard(false);
    setActiveTagSuggestionIndex(-1);
    return true;
  }, [t, tags]);

  const handleAddTag = useCallback(() => {
    if (activeTagSuggestion) {
      commitTag(activeTagSuggestion);
      return;
    }
    commitTag(newTag);
  }, [activeTagSuggestion, commitTag, newTag]);

  const handleRemoveTag = (tagToRemove) => {
    setTags((prev) => prev.filter((tag) => tag !== tagToRemove));
    setTagFeedback('');
    setConfirmingDiscard(false);
  };

  const buildTagsForSave = useCallback(() => {
    const pendingTag = String(newTag || '').trim();
    if (!pendingTag || hasReservedTagPrefix(pendingTag)) return tags;

    const exists = tags.some((tag) => String(tag).trim().toLowerCase() === pendingTag.toLowerCase());
    if (exists) return tags;

    return [...tags, pendingTag];
  }, [newTag, tags]);

  const handleSave = useCallback(async () => {
    if (savePending || !itemId) return;
    setSavePending(true);
    setSaveError('');
    setConfirmingDiscard(false);
    try {
      await Promise.resolve(onSave({
        content,
        note,
        tags: buildTagsForSave(),
        contentEdited: isContentDirty,
      }));
    } catch (error) {
      console.error('Save failed:', error);
      if (mountedRef.current) {
        const message = typeof error === 'string' ? error : (error?.message || String(error));
        setSaveError(t('error.saveFailed', { error: message }));
      }
    } finally {
      if (mountedRef.current) {
        setSavePending(false);
      }
    }
  }, [buildTagsForSave, content, isContentDirty, itemId, mountedRef, note, onSave, savePending, t]);

  const requestClose = useCallback(() => {
    if (savePending) return;
    if (isDirty && !confirmingDiscard) {
      setConfirmingDiscard(true);
      return;
    }
    setConfirmingDiscard(false);
    onCancel();
  }, [confirmingDiscard, isDirty, onCancel, savePending]);

  useModalLayer({
    isOpen: Boolean(item),
    containerRef: dialogRef,
    onDismiss: () => {
      if (effectiveActiveTagSuggestionIndex >= 0) {
        setActiveTagSuggestionIndex(-1);
        return;
      }
      if (isTagInputFocused && filteredTagSuggestions.length > 0) {
        setIsTagInputFocused(false);
        return;
      }
      if (confirmingDiscard) {
        setConfirmingDiscard(false);
        return;
      }
      requestClose();
    },
    canDismiss: () => !savePending,
    autoFocus: false,
    priority: 10,
  });

  const handleModalKeyDown = useCallback((e) => {
    if (e.isComposing || e.nativeEvent?.isComposing) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void handleSave();
    }
  }, [handleSave]);

  const handleTagKeyDown = useCallback((e) => {
    if (e.isComposing || e.nativeEvent?.isComposing) return;

    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void handleSave();
      return;
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (filteredTagSuggestions.length === 0) return;
      e.preventDefault();
      setActiveTagSuggestionIndex((current) => {
        if (e.key === 'ArrowDown') {
          if (current < 0) return 0;
          return Math.min(current + 1, filteredTagSuggestions.length - 1);
        }
        if (current < 0) return filteredTagSuggestions.length - 1;
        return Math.max(current - 1, 0);
      });
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (activeTagSuggestion) {
        commitTag(activeTagSuggestion);
        return;
      }
      commitTag(newTag);
    }
  }, [
    filteredTagSuggestions.length,
    activeTagSuggestion,
    commitTag,
    handleSave,
    newTag,
  ]);

  if (!item) return null;

  const isContentEditMode = initialFocus === 'content';
  const isNoteEditMode = initialFocus === 'note' || item.type_ === 'image';
  const canEdit = item.type_ !== 'image';

  return (
    <div
      className="edit-modal-overlay"
      data-modal-overlay="true"
      onClick={requestClose}
    >
      <div
        ref={dialogRef}
        className={`edit-modal ${isMiniMode ? 'is-mini' : ''} ${isNoteEditMode ? 'is-focus-note' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-modal-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleModalKeyDown}
      >
        <div className="edit-modal-header">
          <h3 id="edit-modal-title">
            {isContentEditMode
              ? t('editModal.editContentTitle')
              : t('editModal.editTitle')}
          </h3>
          <button
            type="button"
            onClick={requestClose}
            disabled={savePending}
            className="edit-modal-close"
            title={t('common.cancel')}
            aria-label={t('common.cancel')}
          >
            <X size={18} />
          </button>
        </div>

        <div className="edit-modal-body" ref={modalBodyRef}>
          {saveError && (
            <div className="edit-modal-error-banner" role="alert">
              {saveError}
            </div>
          )}

          {canEdit ? (
            <div className="edit-modal-field edit-modal-field-content">
              <div className="edit-modal-field-header">
                <label className="edit-modal-label" htmlFor="edit-modal-content-input">
                  {t('editModal.contentOriginal')}
                </label>
                {content ? (
                  <span className="edit-modal-char-count">
                    {t('editModal.charCount', { count: content.length })}
                  </span>
                ) : null}
              </div>
              <textarea
                id="edit-modal-content-input"
                ref={contentEditorRef}
                className="edit-modal-textarea edit-modal-textarea-content"
                placeholder={t('editModal.contentPlaceholder')}
                value={content}
                disabled={itemContentTruncated || savePending}
                onChange={(e) => {
                  setIsContentDirty(true);
                  setContent(e.target.value);
                  setConfirmingDiscard(false);
                }}
                rows={isNoteEditMode ? 3 : 7}
              />
              {itemContentTruncated && (
                <small className="edit-modal-char-count">{t('editModal.truncatedReadOnlyHint')}</small>
              )}
            </div>
          ) : item.type_ === 'image' && item.image_paths ? (
            <div className="edit-modal-field edit-modal-field-image-preview">
              <span className="edit-modal-label">{t('editModal.imagePreview')}</span>
              <div className="edit-modal-image-container">
                <img
                  src={getImageThumbnail(item.image_paths)}
                  alt={t('editModal.imagePreview')}
                  className="edit-modal-image"
                />
              </div>
            </div>
          ) : null}

          <div className="edit-modal-field edit-modal-field-note" ref={noteFieldRef}>
            <label className="edit-modal-label" htmlFor="edit-modal-note-input">
              {t('editModal.note')}
            </label>
            <textarea
              id="edit-modal-note-input"
              ref={noteEditorRef}
              className="edit-modal-textarea edit-modal-textarea-note"
              placeholder={t('editModal.notePlaceholder')}
              value={note}
              disabled={savePending}
              onChange={(e) => {
                setNote(e.target.value);
                setConfirmingDiscard(false);
              }}
              rows={3}
            />
          </div>

          <div className="edit-modal-field edit-modal-field-tags">
            <label className="edit-modal-label" htmlFor="edit-modal-tag-input">
              {t('editModal.tags')}
            </label>
            <div className="edit-modal-tag-input-wrapper">
              <input
                id="edit-modal-tag-input"
                type="text"
                className="edit-modal-tag-input"
                placeholder={t('editModal.addTagPlaceholder')}
                value={newTag}
                disabled={savePending}
                onChange={(e) => {
                  setNewTag(e.target.value);
                  setTagFeedback('');
                  setConfirmingDiscard(false);
                  setActiveTagSuggestionIndex(-1);
                }}
                onKeyDown={handleTagKeyDown}
                onFocus={() => setIsTagInputFocused(true)}
                onBlur={() => {
                  if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
                  blurTimerRef.current = setTimeout(() => setIsTagInputFocused(false), 120);
                }}
              />
              <button
                type="button"
                onClick={handleAddTag}
                disabled={savePending}
                className="edit-modal-tag-add-btn"
                title={t('editModal.addTag')}
                aria-label={t('editModal.addTag')}
              >
                +
              </button>
            </div>
            {tagFeedback && (
              <small className="edit-modal-tag-feedback" role="status">
                {tagFeedback}
              </small>
            )}
            {isTagInputFocused && filteredTagSuggestions.length > 0 && (
              <div className="edit-modal-tag-suggestions" ref={tagSuggestionsRef}>
                {filteredTagSuggestions.map((tag, index) => (
                  <button
                    key={tag}
                    type="button"
                    data-suggestion-index={index}
                    className={`edit-modal-tag-suggestion-item ${effectiveActiveTagSuggestionIndex === index ? 'active' : ''}`}
                    onMouseEnter={() => setActiveTagSuggestionIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => commitTag(tag)}
                  >
                    <Tag size={12} className="edit-modal-tag-suggestion-icon" />
                    <span>{tag}</span>
                  </button>
                ))}
              </div>
            )}

            {tags.length > 0 && (
              <div className="edit-modal-tags">
                {tags.map((tag) => (
                  <span key={tag} className="edit-modal-tag">
                    {parseSystemTag(tag).displayText || tag}
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      disabled={savePending}
                      className="edit-modal-tag-remove"
                      title={t('common.delete')}
                      aria-label={t('common.delete')}
                    >
                      <X size={14} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="edit-modal-footer">
          {confirmingDiscard ? (
            <div className="edit-modal-discard-confirm" role="alert">
              <span>{t('editModal.discardChangesHint')}</span>
              <div className="edit-modal-actions">
                <button
                  type="button"
                  onClick={() => setConfirmingDiscard(false)}
                  className="edit-modal-btn cancel"
                >
                  {t('edit.cancel')}
                </button>
                <button
                  type="button"
                  onClick={onCancel}
                  className="edit-modal-btn danger"
                >
                  {t('editModal.discardChangesConfirm')}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="edit-modal-hints">
                <span className="hint-item">{t('editModal.saveHint')}</span>
                <span className="hint-divider">|</span>
                <span className="hint-item">{t('editModal.cancelHint')}</span>
              </div>
              <div className="edit-modal-actions">
                <button type="button" onClick={requestClose} disabled={savePending} className="edit-modal-btn cancel">
                  {t('edit.cancel')}
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  className="edit-modal-btn submit"
                  disabled={savePending}
                >
                  {t('editModal.savePrimary')}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default EditModal;
