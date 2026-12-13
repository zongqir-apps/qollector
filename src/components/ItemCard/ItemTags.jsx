import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, X, Tag } from 'lucide-react';
import {
  getTags,
  getSourceApp,
  getSourceDisplay,
  buildSourceTag,
  buildTypeTag,
  hasReservedTagPrefix,
} from '../../utils/tagHelpers';

function ItemTags({
  item, selectedTags, onTagClick,
  addingTagItemId, newTagInput, onNewTagInputChange,
  onTagInputKeyDown, onStartAddTag, onCancelAddTag,
  onAddTagToItem, filteredUserTags, hideTypeTag,
  singleRow = false,
}) {
  const { t } = useTranslation();

  const allTags = getTags(item.tags);
  const userTags = allTags.filter((tag) => !hasReservedTagPrefix(tag));
  const aiTags = allTags.filter((tag) => tag.toLowerCase().startsWith('ai:'));
  const visibleAiTags = singleRow ? aiTags : aiTags.slice(0, 3);
  const sourceApp = getSourceApp(item.metadata);
  const sourceTag = buildSourceTag(sourceApp, t);
  const sourceDisplay = sourceTag ? getSourceDisplay(item.metadata) : '';
  const isAdding = addingTagItemId === item.id;
  const suggestionsRef = useRef(null);
  const blurCancelTimerRef = useRef(null);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const [prevAddState, setPrevAddState] = useState({ isAdding, itemId: item.id });

  if (prevAddState.isAdding !== isAdding || prevAddState.itemId !== item.id) {
    setPrevAddState({ isAdding, itemId: item.id });
    setActiveSuggestionIndex(-1);
  }

  const suggestionCandidates = useMemo(() => (
    Array.isArray(filteredUserTags) ? filteredUserTags.slice(0, 8) : []
  ), [filteredUserTags]);
  const effectiveActiveSuggestionIndex = (isAdding && suggestionCandidates.length > 0)
    ? (activeSuggestionIndex >= suggestionCandidates.length
      ? suggestionCandidates.length - 1
      : activeSuggestionIndex)
    : -1;
  const activeSuggestion = effectiveActiveSuggestionIndex >= 0
    ? suggestionCandidates[effectiveActiveSuggestionIndex] || null
    : null;
  const canSubmitTag = Boolean(newTagInput.trim() || activeSuggestion);

  useEffect(() => {
    if (!isAdding && blurCancelTimerRef.current) {
      clearTimeout(blurCancelTimerRef.current);
      blurCancelTimerRef.current = null;
    }
    return () => {
      if (blurCancelTimerRef.current) {
        clearTimeout(blurCancelTimerRef.current);
        blurCancelTimerRef.current = null;
      }
    };
  }, [isAdding]);

  useEffect(() => {
    if (!isAdding || effectiveActiveSuggestionIndex < 0) return;
    const activeItem = suggestionsRef.current?.querySelector(
      `[data-suggestion-index="${effectiveActiveSuggestionIndex}"]`,
    );
    activeItem?.scrollIntoView?.({ block: 'nearest' });
  }, [isAdding, effectiveActiveSuggestionIndex]);

  const handleTagChipKeyDown = (tagValue, event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      onTagClick?.(tagValue, event);
    }
  };

  const tagNodes = [];

  if (!hideTypeTag && item.type_) {
    const typeTag = buildTypeTag(item.type_, t);
    if (typeTag) {
      const displayName = t(`search.typeFilter.${item.type_}`);
      tagNodes.push(
        <span
          key={`type-${item.type_}`}
          role="button"
          tabIndex={0}
          className={`tag type-tag ${selectedTags.includes(typeTag) ? 'selected' : ''}`}
          onClick={(e) => onTagClick(typeTag, e)}
          onKeyDown={(e) => handleTagChipKeyDown(typeTag, e)}
          title={t('item.clickToFilterType')}
        >
          <span>{displayName}</span>
        </span>,
      );
    }
  }

  userTags.forEach((tag, idx) => {
    tagNodes.push(
      <span
        key={`user-${idx}-${tag}`}
        role="button"
        tabIndex={0}
        className={`tag user-tag ${selectedTags.includes(tag) ? 'selected' : ''}`}
        onClick={(e) => onTagClick(tag, e)}
        onKeyDown={(e) => handleTagChipKeyDown(tag, e)}
        title={t('item.clickToFilter')}
      >
        <span>{tag}</span>
      </span>,
    );
  });

  if (sourceTag) {
    tagNodes.push(
      <span
        key={`source-${sourceApp}`}
        role="button"
        tabIndex={0}
        className={`tag source-tag ${selectedTags.includes(sourceTag) ? 'selected' : ''}`}
        onClick={(e) => onTagClick(sourceTag, e)}
        onKeyDown={(e) => handleTagChipKeyDown(sourceTag, e)}
        title={sourceDisplay || sourceApp}
      >
        <span>{sourceApp}</span>
      </span>,
    );
  }

  visibleAiTags.forEach((tag, idx) => {
    const displayTag = tag.substring(3);
    tagNodes.push(
      <span
        key={`ai-${idx}-${displayTag}`}
        role="button"
        tabIndex={0}
        className={`tag ai-tag ${selectedTags.includes(tag) ? 'selected' : ''}`}
        onClick={(e) => onTagClick(tag, e)}
        onKeyDown={(e) => handleTagChipKeyDown(tag, e)}
        title={t('item.clickToFilterAI')}
      >
        <span>{displayTag}</span>
      </span>,
    );
  });

  const addControl = isAdding ? (
    <div className="add-tag-input-wrapper">
      <input
        type="text"
        value={newTagInput}
        onChange={(e) => {
          onNewTagInputChange(e.target.value);
          setActiveSuggestionIndex(-1);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (suggestionCandidates.length === 0) return;
            e.preventDefault();
            setActiveSuggestionIndex((current) => {
              if (e.key === 'ArrowDown') {
                if (current < 0) return 0;
                return Math.min(current + 1, suggestionCandidates.length - 1);
              }
              if (current < 0) return suggestionCandidates.length - 1;
              return Math.max(current - 1, 0);
            });
            return;
          }

          if (e.key === 'Enter' && activeSuggestion) {
            e.preventDefault();
            onAddTagToItem(item, activeSuggestion);
            return;
          }

          onTagInputKeyDown(item, e);
        }}
        placeholder={t('edit.enterTag')}
        className="add-tag-input"
        autoFocus
        onBlur={(e) => {
          const nextTarget = e.relatedTarget;
          const staysInside = nextTarget instanceof Element && Boolean(nextTarget.closest('.add-tag-input-wrapper'));
          if (!staysInside) {
            if (blurCancelTimerRef.current) {
              clearTimeout(blurCancelTimerRef.current);
            }
            blurCancelTimerRef.current = setTimeout(() => {
              blurCancelTimerRef.current = null;
              onCancelAddTag();
            }, 150);
          }
        }}
      />
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (activeSuggestion) {
            onAddTagToItem(item, activeSuggestion);
            return;
          }
          if (newTagInput.trim()) {
            onAddTagToItem(item, newTagInput.trim());
          }
        }}
        className="tag-btn-confirm"
        title={t('item.confirmTag')}
        aria-label={t('item.confirmTag')}
        disabled={!canSubmitTag}
      >
        <Check size={10} />
      </button>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onCancelAddTag}
        className="tag-btn-cancel"
        title={t('item.cancelTag')}
        aria-label={t('item.cancelTag')}
      >
        <X size={10} />
      </button>
      {suggestionCandidates.length > 0 && (
        <div
          className="tag-suggestions"
          ref={suggestionsRef}
          onMouseDown={(e) => e.preventDefault()}
        >
          {suggestionCandidates.map((tag, idx) => (
            <div
              key={tag}
              data-suggestion-index={idx}
              className={`tag-suggestion-item ${effectiveActiveSuggestionIndex === idx ? 'active' : ''}`}
              onClick={() => onAddTagToItem(item, tag)}
              onMouseEnter={() => setActiveSuggestionIndex(idx)}
            >
              <Tag size={12} className="tag-suggestion-icon" />
              {tag}
            </div>
          ))}
        </div>
      )}
    </div>
  ) : (
    <button
      type="button"
      className="add-tag-btn"
      onClick={(e) => {
        e.stopPropagation();
        onStartAddTag(item, e);
      }}
      title={t('item.addTag')}
      aria-label={t('item.addTag')}
    >
      +
    </button>
  );

  if (singleRow) {
    return (
      <div className="item-tags item-tags-single-row">
        <div className="item-tags-line">
          {tagNodes}
        </div>
        <div className="item-tags-actions">
          {addControl}
        </div>
      </div>
    );
  }

  return (
    <div className="item-tags">
      {tagNodes}
      {addControl}
    </div>
  );
}

export default memo(ItemTags);
