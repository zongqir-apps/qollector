import { memo, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { getOverlayPortalTarget } from '../../utils/domHelpers';
import { useTranslation } from 'react-i18next';
import { Tag, X, Plus, Sparkles, Check } from 'lucide-react';
import { getTags, hasReservedTagPrefix } from '../../utils/tagHelpers';
import useIsMounted from '../hooks/useIsMounted';
import useAnchoredPopover from './useAnchoredPopover';

const POPOVER_WIDTH = 300;
const VIEWPORT_PADDING = 10;

function QuickTagPopover({
  item,
  anchorPosition,
  availableUserTags = [],
  isMiniMode = false,
  onClose,
  onUpdateTags,
  onAddTag,
  onRemoveTag,
  onPromoteAiTag = undefined,
}) {
  const { t } = useTranslation();
  const popoverRef = useRef(null);
  const inputRef = useRef(null);
  const backdropPointerDownRef = useRef(false);
  const mountedRef = useIsMounted();
  const [newTagInput, setNewTagInput] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, [item?.id]);

  const rawInitialTags = useMemo(() => getTags(item?.tags), [item?.tags]);

  const initialUserTags = useMemo(
    () => rawInitialTags.filter((tag) => typeof tag === 'string' && !hasReservedTagPrefix(tag)),
    [rawInitialTags],
  );

  const tagSyncKey = `${item?.id ?? ''}\u0000${item?.tags ?? ''}`;
  const [prevTagSyncKey, setPrevTagSyncKey] = useState(tagSyncKey);
  const [prevItemId, setPrevItemId] = useState(item?.id ?? null);
  const [selectedUserTags, setSelectedUserTags] = useState(initialUserTags);

  if (tagSyncKey !== prevTagSyncKey) {
    setPrevTagSyncKey(tagSyncKey);
    setSelectedUserTags(initialUserTags);
  }
  if ((item?.id ?? null) !== prevItemId) {
    setPrevItemId(item?.id ?? null);
    setNewTagInput('');
  }

  const aiCandidateTags = useMemo(() => (
    rawInitialTags
      .filter((tag) => typeof tag === 'string' && tag.toLowerCase().startsWith('ai:'))
      .map((tag) => tag.slice(3).trim())
      .filter((tag) => Boolean(tag) && !selectedUserTags.some((ut) => ut.toLowerCase() === tag.toLowerCase()))
  ), [rawInitialTags, selectedUserTags]);

  const normalizedInput = newTagInput.trim().toLowerCase();

  const suggestedTags = useMemo(() => {
    const candidates = (availableUserTags || []).filter(
      (tag) => typeof tag === 'string' && tag.trim() && !hasReservedTagPrefix(tag.trim()),
    );

    if (!normalizedInput) {
      return candidates.slice(0, 10);
    }
    return candidates
      .filter((tag) => tag.toLowerCase().includes(normalizedInput))
      .slice(0, 10);
  }, [availableUserTags, normalizedInput]);

  const handleAddInputTag = useCallback(() => {
    const tag = newTagInput.trim();
    if (!tag || hasReservedTagPrefix(tag)) return;
    if (!selectedUserTags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) {
      setSelectedUserTags((prev) => [...prev, tag]);
    }
    setNewTagInput('');
    inputRef.current?.focus();
  }, [newTagInput, selectedUserTags]);

  const handleToggleSuggestedTag = useCallback((tagName) => {
    const tag = typeof tagName === 'string' ? tagName.trim() : '';
    if (!tag) return;
    setSelectedUserTags((prev) => {
      const exists = prev.some((existing) => existing.toLowerCase() === tag.toLowerCase());
      if (exists) {
        return prev.filter((existing) => existing.toLowerCase() !== tag.toLowerCase());
      }
      return [...prev, tag];
    });
  }, []);

  const handleRemoveExistingTag = useCallback((tagName) => {
    setSelectedUserTags((prev) => prev.filter((existing) => existing !== tagName));
  }, []);

  const handlePromoteAiCandidate = useCallback((candidateTag) => {
    const tag = typeof candidateTag === 'string' ? candidateTag.trim() : '';
    if (!tag) return;
    setSelectedUserTags((prev) => {
      if (prev.some((existing) => existing.toLowerCase() === tag.toLowerCase())) return prev;
      return [...prev, tag];
    });
  }, []);

  const handleSaveAndClose = useCallback(async () => {
    if (busy || !item) return;

    const finalSelected = selectedUserTags.filter((tag) => typeof tag === 'string' && !hasReservedTagPrefix(tag));
    const draftText = newTagInput.trim();
    if (
      draftText
      && !hasReservedTagPrefix(draftText)
      && !finalSelected.some((existing) => existing.toLowerCase() === draftText.toLowerCase())
    ) {
      finalSelected.push(draftText);
    }

    const unpromotedAiTags = rawInitialTags.filter(
      (tag) =>
        typeof tag === 'string'
        && tag.toLowerCase().startsWith('ai:')
        && !finalSelected.some((ut) => ut.toLowerCase() === tag.slice(3).trim().toLowerCase()),
    );

    const otherSystemTags = rawInitialTags.filter(
      (tag) =>
        typeof tag === 'string'
        && !tag.toLowerCase().startsWith('ai:')
        && hasReservedTagPrefix(tag),
    );

    const finalTags = Array.from(new Set([...otherSystemTags, ...finalSelected, ...unpromotedAiTags]));

    setBusy(true);
    try {
      if (onUpdateTags) {
        await onUpdateTags(item, finalTags);
      } else {
        const initialLower = new Set(initialUserTags.map((tag) => tag.toLowerCase()));
        const finalLower = new Set(finalSelected.map((tag) => tag.toLowerCase()));
        const added = finalSelected.filter((tag) => !initialLower.has(tag.toLowerCase()));
        const removed = initialUserTags.filter((tag) => !finalLower.has(tag.toLowerCase()));
        for (const tag of added) {
          const hasMatchingAi = rawInitialTags.some(
            (existing) => existing.toLowerCase() === `ai:${tag.toLowerCase()}`,
          );
          if (hasMatchingAi && onPromoteAiTag) {
            await onPromoteAiTag(item, tag);
          } else {
            await onAddTag?.(item, tag);
          }
        }
        for (const tag of removed) {
          await onRemoveTag?.(item, tag);
        }
      }
      if (mountedRef.current) {
        onClose();
      }
    } catch (err) {
      console.error('Failed to save tags:', err);
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }, [
    busy,
    initialUserTags,
    item,
    mountedRef,
    newTagInput,
    onAddTag,
    onClose,
    onPromoteAiTag,
    onRemoveTag,
    onUpdateTags,
    rawInitialTags,
    selectedUserTags,
  ]);

  const { positionStyle } = useAnchoredPopover({
    isOpen: Boolean(item),
    popoverRef,
    anchorPosition,
    isMiniMode,
    width: POPOVER_WIDTH,
    estimatedHeight: 320,
    viewportPadding: VIEWPORT_PADDING,
    gap: 6,
    maxWidthExtra: 20,
    onClose,
    canDismiss: !busy,
  });

  const handlePopoverKeyDown = useCallback((event) => {
    if (event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return;
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      void handleSaveAndClose();
    }
  }, [handleSaveAndClose]);

  const portalTarget = getOverlayPortalTarget();
  if (!portalTarget) return null;

  return createPortal(
    <div
      className="quick-tag-popover-portal popover-backdrop-catcher"
      onPointerDown={(e) => {
        e.stopPropagation();
        backdropPointerDownRef.current = e.target === e.currentTarget && !busy;
        if (backdropPointerDownRef.current) {
          e.preventDefault();
        }
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        const shouldClose = backdropPointerDownRef.current && e.target === e.currentTarget && !busy;
        backdropPointerDownRef.current = false;
        if (shouldClose) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div
        ref={popoverRef}
        className="quick-tag-popover"
        role="dialog"
        aria-modal="true"
        aria-label={t('item.tagManagement')}
        tabIndex={-1}
        style={/** @type {import('react').CSSProperties} */ (positionStyle)}
        onKeyDown={handlePopoverKeyDown}
      >
        <div className="quick-tag-header">
          <div className="quick-tag-title">
            <Tag size={13} className="quick-tag-icon" />
            <span>{t('item.tagManagement')}</span>
          </div>
          <button
            type="button"
            className="quick-tag-close-btn"
            onClick={onClose}
            disabled={busy}
            title={t('common.close')}
            aria-label={t('common.close')}
          >
            <X size={13} />
          </button>
        </div>

        <div className="quick-tag-input-row">
          <input
            ref={inputRef}
            type="text"
            className="quick-tag-input"
            value={newTagInput}
            onChange={(e) => setNewTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                if (newTagInput.trim()) {
                  handleAddInputTag();
                } else {
                  void handleSaveAndClose();
                }
              }
            }}
            placeholder={t('item.quickTagPlaceholder')}
            disabled={busy}
          />
          <button
            type="button"
            className="quick-tag-add-btn"
            onClick={handleAddInputTag}
            disabled={!newTagInput.trim() || busy}
            title={t('item.addTag')}
            aria-label={t('item.addTag')}
          >
            <Plus size={13} />
          </button>
        </div>

        <div className="quick-tag-section">
          <div className="quick-tag-section-title">
            {t('item.quickTagCurrentTags')}
          </div>
          <div className="quick-tag-chips-wrap">
            {selectedUserTags.length > 0 ? (
              selectedUserTags.map((tag) => (
                <span key={tag} className="quick-tag-chip active">
                  <span className="quick-tag-chip-label">{tag}</span>
                  <button
                    type="button"
                    className="quick-tag-chip-remove"
                    onClick={() => handleRemoveExistingTag(tag)}
                    title={t('item.removeTag')}
                    aria-label={`${t('item.removeTag')} ${tag}`}
                    disabled={busy}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))
            ) : (
              <span className="quick-tag-empty-hint">{t('item.quickTagNoTags')}</span>
            )}
          </div>
        </div>

        {aiCandidateTags.length > 0 && (
          <div className="quick-tag-section ai-section">
            <div className="quick-tag-section-title ai-title">
              <Sparkles size={11} />
              <span>{t('item.quickTagAiSuggested')}</span>
            </div>
            <div className="quick-tag-chips-wrap">
              {aiCandidateTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="quick-tag-chip ai-candidate"
                  onClick={() => handlePromoteAiCandidate(tag)}
                  disabled={busy}
                  title={t('item.quickTagPromoteAiHint')}
                >
                  <Plus size={10} className="ai-plus-icon" />
                  <span>{tag}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {suggestedTags.length > 0 && (
          <div className="quick-tag-section">
            <div className="quick-tag-section-title">
              {t('item.quickTagSuggested')}
            </div>
            <div className="quick-tag-chips-wrap">
              {suggestedTags.map((tag) => {
                const isSelected = selectedUserTags.some(
                  (existing) => existing.toLowerCase() === tag.toLowerCase(),
                );
                return (
                  <button
                    key={tag}
                    type="button"
                    className={`quick-tag-chip suggestion ${isSelected ? 'selected' : ''}`}
                    onClick={() => handleToggleSuggestedTag(tag)}
                    disabled={busy}
                    aria-pressed={isSelected}
                  >
                    {isSelected && <Check size={10} className="quick-tag-chip-check" />}
                    <span>{tag}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="quick-tag-footer">
          <button
            type="button"
            className="quick-tag-btn-cancel"
            onClick={onClose}
            disabled={busy}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="quick-tag-btn-confirm"
            onClick={() => void handleSaveAndClose()}
            disabled={busy}
          >
            <Check size={12} />
            <span>{t('common.confirm')}</span>
          </button>
        </div>
      </div>
    </div>,
    portalTarget,
  );
}

export default memo(QuickTagPopover);
