import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Tag } from 'lucide-react';
import useAppStore from './store/useAppStore';
import { getImageThumbnail } from './utils/imageHelpers';
import { hasReservedTagPrefix, parseSystemTag } from './utils/tagHelpers';
import './EditModal.css';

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

  const noteEditorRef = useRef(null);
  const noteFieldRef = useRef(null);
  const modalBodyRef = useRef(null);
  const tagSuggestionsRef = useRef(null);
  const contentEditorRef = useRef(null);
  const blurTimerRef = useRef(null);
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
    if (itemId) {
      setContent(itemContent);
      setNote(itemNote);
      try {
        const parsedTags = itemTags ? JSON.parse(itemTags) : [];
        setTags(Array.isArray(parsedTags) ? parsedTags : []);
      } catch {
        setTags([]);
      }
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

  const rankedUserTags = useMemo(() => {
    const statsByTag = new Map();
    items.forEach((candidate) => {
      const rankTimestamp = Math.max(candidate.updated_at || 0, candidate.created_at || 0);
      let parsedTags = [];
      try {
        const raw = candidate.tags ? JSON.parse(candidate.tags) : [];
        parsedTags = Array.isArray(raw) ? raw : [];
      } catch {
        parsedTags = [];
      }
      const uniqueUserTags = new Set(
        parsedTags.filter((tag) => typeof tag === 'string' && !tag.startsWith('AI:')),
      );
      uniqueUserTags.forEach((tag) => {
        const normalized = tag.trim();
        if (!normalized) return;
        const existing = statsByTag.get(normalized);
        if (existing) {
          existing.count += 1;
          if (rankTimestamp > existing.lastUsedAt) existing.lastUsedAt = rankTimestamp;
          return;
        }
        statsByTag.set(normalized, { tag: normalized, count: 1, lastUsedAt: rankTimestamp });
      });
    });
    return Array.from(statsByTag.values())
      .sort((a, b) => (
        b.count - a.count
        || b.lastUsedAt - a.lastUsedAt
        || a.tag.localeCompare(b.tag)
      ))
      .map((stat) => stat.tag);
  }, [items]);

  const filteredTagSuggestions = useMemo(() => {
    const normalizedQuery = newTag.trim().toLowerCase();
    const existingTags = new Set(tags.map((tag) => String(tag).trim().toLowerCase()));
    const availableTags = rankedUserTags.filter((tag) => !existingTags.has(tag.toLowerCase()));

    if (!normalizedQuery) return availableTags.slice(0, 8);

    const prefixMatches = [];
    const partialMatches = [];
    availableTags.forEach((tag) => {
      const lowered = tag.toLowerCase();
      if (!lowered.includes(normalizedQuery)) return;
      if (lowered.startsWith(normalizedQuery)) {
        prefixMatches.push(tag);
      } else {
        partialMatches.push(tag);
      }
    });
    return [...prefixMatches, ...partialMatches].slice(0, 8);
  }, [newTag, tags, rankedUserTags]);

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
    if (!normalized) return false;
    if (hasReservedTagPrefix(normalized)) return false;

    const exists = tags.some((tag) => String(tag).trim().toLowerCase() === normalized.toLowerCase());
    if (exists) return false;

    setTags((prev) => [...prev, normalized]);
    setNewTag('');
    setActiveTagSuggestionIndex(-1);
    return true;
  }, [tags]);

  const handleAddTag = useCallback(() => {
    if (activeTagSuggestion) {
      commitTag(activeTagSuggestion);
      return;
    }
    commitTag(newTag);
  }, [activeTagSuggestion, commitTag, newTag]);

  const handleRemoveTag = (tagToRemove) => {
    setTags(tags.filter((tag) => tag !== tagToRemove));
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
    try {
      await Promise.resolve(onSave({
        content,
        note,
        tags: buildTagsForSave(),
        contentEdited: isContentDirty,
      }));
    } catch (error) {
      console.error('Save failed:', error);
    } finally {
      setSavePending(false);
    }
  }, [buildTagsForSave, content, isContentDirty, itemId, note, onSave, savePending]);

  useEffect(() => {
    const onGlobalKeyDown = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.nativeEvent?.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      if (effectiveActiveTagSuggestionIndex >= 0) {
        setActiveTagSuggestionIndex(-1);
        return;
      }
      if (isTagInputFocused && filteredTagSuggestions.length > 0) {
        setIsTagInputFocused(false);
        return;
      }
      if (!savePending) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown, true);
    return () => window.removeEventListener('keydown', onGlobalKeyDown, true);
  }, [effectiveActiveTagSuggestionIndex, filteredTagSuggestions.length, isTagInputFocused, onCancel, savePending]);

  const handleKeyDown = (e) => {
    if (e.isComposing || e.nativeEvent?.isComposing) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void handleSave();
    }
  };

  const handleTagKeyDown = useCallback((e) => {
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
      if (e.isComposing || e.nativeEvent?.isComposing) return;
      e.preventDefault();
      if (activeTagSuggestion) {
        commitTag(activeTagSuggestion);
        return;
      }
      commitTag(newTag);
      return;
    }

    if (e.key === 'Escape' && effectiveActiveTagSuggestionIndex >= 0) {
      e.preventDefault();
      e.stopPropagation();
      setActiveTagSuggestionIndex(-1);
    }
  }, [
    filteredTagSuggestions.length,
    activeTagSuggestion,
    effectiveActiveTagSuggestionIndex,
    commitTag,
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
      onClick={() => {
        if (!savePending) onCancel();
      }}
    >
      <div
        className={`edit-modal ${isMiniMode ? 'is-mini' : ''} ${isNoteEditMode ? 'is-focus-note' : ''}`}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="edit-modal-header">
          <h3>
            {isContentEditMode
              ? t('editModal.editContentTitle')
              : t('editModal.editTitle')}
          </h3>
          <button type="button" onClick={onCancel} disabled={savePending} className="edit-modal-close" title={t('common.cancel')}>
            <X size={18} />
          </button>
        </div>

        <div className="edit-modal-body" ref={modalBodyRef}>
          {canEdit ? (
            <div className="edit-modal-field edit-modal-field-content">
              <div className="edit-modal-field-header">
                <label className="edit-modal-label">{t('editModal.contentOriginal')}</label>
                {content ? (
                  <span className="edit-modal-char-count">
                    {t('editModal.charCount', { count: content.length })}
                  </span>
                ) : null}
              </div>
              <textarea
                ref={contentEditorRef}
                className="edit-modal-textarea edit-modal-textarea-content"
                placeholder={t('editModal.contentPlaceholder')}
                value={content}
                disabled={itemContentTruncated}
                onChange={(e) => {
                  setIsContentDirty(true);
                  setContent(e.target.value);
                }}
                onKeyDown={handleKeyDown}
                rows={isNoteEditMode ? 3 : 7}
              />
              {itemContentTruncated && (
                <small className="edit-modal-char-count">{t('editModal.truncatedReadOnlyHint')}</small>
              )}
            </div>
          ) : item.type_ === 'image' && item.image_paths ? (
            <div className="edit-modal-field edit-modal-field-image-preview">
              <label className="edit-modal-label">{t('editModal.imagePreview')}</label>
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
            <label className="edit-modal-label">{t('editModal.note')}</label>
            <textarea
              ref={noteEditorRef}
              className="edit-modal-textarea edit-modal-textarea-note"
              placeholder={t('editModal.notePlaceholder')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={3}
            />
          </div>

          <div className="edit-modal-field edit-modal-field-tags">
            <label className="edit-modal-label">{t('editModal.tags')}</label>
            <div className="edit-modal-tag-input-wrapper">
              <input
                type="text"
                className="edit-modal-tag-input"
                placeholder={t('editModal.addTagPlaceholder')}
                value={newTag}
                onChange={(e) => {
                  setNewTag(e.target.value);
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
                className="edit-modal-tag-add-btn"
                title={t('editModal.addTag')}
              >
                +
              </button>
            </div>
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
                {tags.map((tag, index) => (
                  <span key={index} className="edit-modal-tag">
                    {parseSystemTag(tag).displayText || tag}
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      className="edit-modal-tag-remove"
                      title={t('common.delete')}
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
          <div className="edit-modal-hints">
            <span className="hint-item">{t('editModal.saveHint')}</span>
            <span className="hint-divider">|</span>
            <span className="hint-item">{t('editModal.cancelHint')}</span>
          </div>
          <div className="edit-modal-actions">
            <button type="button" onClick={onCancel} disabled={savePending} className="edit-modal-btn cancel">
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
        </div>
      </div>
    </div>
  );
}

export default EditModal;
