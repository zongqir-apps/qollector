import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Star,
  GripVertical,
  ExternalLink,
  Check,
  FolderOpen,
  Palette,
  Languages,
  ClipboardPaste,
  Copy,
} from 'lucide-react';
import { formatDate, getTimelineColor } from '../../utils/formatters';
import { getCardTagPreviewLimit } from '../../utils/cardDensity';
import useAppStore from '../../store/useAppStore';
import { INTERNAL_DRAG_MIME } from '../../constants/dragDrop';
import { shouldIgnoreDragStartTarget } from '../../utils/previewInteractionPolicy';
import useEscapeDismiss from '../hooks/useEscapeDismiss';
import useIsMounted from '../hooks/useIsMounted';
import useCardViewModel from '../shared/useCardViewModel';
import CardContentBody from '../shared/CardContentBody';
import {
  CardColorPicker,
  CardTypeIcon,
  preventActionDrag,
  stopActionClick,
  stopActionPointerDown,
} from '../shared/cardRenderHelpers';

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function CompactCard({
  item,
  index,
  isMultiSelected,
  isSelectionMode,
  timeTick,
  searchExplain,
  supportsNativeExternalDrag,
  onStartExternalDrag,
  onQuickPaste,
  onToggleFavorite,
  onOpenItem,
  onRevealInFolder,
  onSetCardBackground,
  onTagClick,
  onToggleMultiSelect,
  onDoubleClick,
  onOpenQuickNote,
}) {
  const { t, i18n } = useTranslation();
  const isMiniMode = useAppStore((s) => s.isMiniMode);
  const autoPasteOnDoubleClick = useAppStore((s) => s.autoPasteOnDoubleClick);
  const handleCopyPlainText = useAppStore((s) => s.handleCopyPlainText);
  const copyFeedbackKind = useAppStore((s) => (
    s.copiedItemId === item.id && s.copyFeedbackSource === 'history'
      ? (s.lastCopyWasAutoPaste ? 'auto' : 'copied')
      : null
  ));
  const isSelected = useAppStore((s) => s.panelMode === 'preview' && s.previewItem?.id === item.id);
  const isFocused = useAppStore((s) => s.focusedIndex === index);
  const isCopied = copyFeedbackKind !== null;

  const [showColorPicker, setShowColorPicker] = useState(false);
  const [showTranslation, setShowTranslation] = useState(false);
  const [copiedTranslation, setCopiedTranslation] = useState(false);
  const [isContentExpanded, setIsContentExpanded] = useState(false);
  const colorPickerRef = useRef(null);
  const copyTranslationTimerRef = useRef(null);
  const dragOutCleanupRef = useRef(null);
  const draggingSelfRef = useRef(false);
  const mountedRef = useIsMounted();

  const viewModel = useCardViewModel({
    item,
    language: i18n.language,
    timeTick,
    justNowLabel: t('item.justNow'),
    isContentExpanded,
    showTranslation,
    includeLegacyExplorerFiles: true,
    fallbackToOcrText: false,
  });

  const {
    effectiveTimestamp,
    timeLabel,
    translation,
    sourceApp,
    userTags,
    cardBackground,
    hasCustomCardBackground,
    isCurl,
    parsedCurl,
    isDateTime,
    parsedLink,
    renderableFiles,
    rawContent,
    isTooLong,
    contentToDisplay,
    contentPreview,
    translatedPreview,
    userNote,
  } = viewModel;

  const timelineColor = getTimelineColor(effectiveTimestamp);
  const tagPreviewLimit = getCardTagPreviewLimit('history', { isMiniMode });
  const visibleUserTags = useMemo(
    () => userTags.slice(0, tagPreviewLimit),
    [userTags, tagPreviewLimit],
  );
  const hiddenUserTagsCount = Math.max(userTags.length - tagPreviewLimit, 0);

  const canDragOut = supportsNativeExternalDrag
    && (
      item.type_ === 'file'
      || item.type_ === 'image'
      || (item.type_ === 'text' && typeof item.content === 'string' && item.content.trim().length > 0)
    );
  const canOpen = item.type_ === 'link' || item.type_ === 'file';
  const itemTypeClass = item.code_language ? 'type-code' : `type-${item.type_ || 'text'}`;
  const searchSources = Array.isArray(searchExplain?.sources) ? searchExplain.sources : [];
  const searchSnippet = typeof searchExplain?.snippet === 'string' ? searchExplain.snippet : '';
  const searchHighlightTerm = typeof searchExplain?.highlightTerm === 'string' ? searchExplain.highlightTerm : '';

  useEffect(() => () => {
    if (copyTranslationTimerRef.current) {
      clearTimeout(copyTranslationTimerRef.current);
      copyTranslationTimerRef.current = null;
    }
    if (dragOutCleanupRef.current) {
      dragOutCleanupRef.current();
      dragOutCleanupRef.current = null;
    }
    if (draggingSelfRef.current) {
      draggingSelfRef.current = false;
      document.documentElement.removeAttribute('data-internal-drag');
    }
  }, []);

  useEscapeDismiss(showColorPicker, () => setShowColorPicker(false));

  useEffect(() => {
    if (!showColorPicker) return undefined;
    const handlePointerDown = (event) => {
      if (colorPickerRef.current?.contains(event.target)) return;
      setShowColorPicker(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [showColorPicker]);

  const handleBackgroundSelect = useCallback((backgroundId) => {
    onSetCardBackground?.(item, backgroundId);
    setShowColorPicker(false);
  }, [item, onSetCardBackground]);

  const toggleExpand = useCallback(() => {
    setIsContentExpanded((prev) => !prev);
  }, []);

  const handleDragOutMouseDown = useCallback((e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (dragOutCleanupRef.current) {
      dragOutCleanupRef.current();
      dragOutCleanupRef.current = null;
    }
    const startX = e.clientX;
    const startY = e.clientY;
    let triggered = false;
    function onMove(moveEvent) {
      if (triggered) return;
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (dx * dx + dy * dy >= 16) {
        triggered = true;
        cleanup();
        onStartExternalDrag?.(item);
      }
    }
    function cleanup() {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', cleanup, true);
      window.removeEventListener('blur', cleanup);
      if (dragOutCleanupRef.current === cleanup) {
        dragOutCleanupRef.current = null;
      }
    }
    dragOutCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', cleanup, true);
    window.addEventListener('blur', cleanup);
  }, [item, onStartExternalDrag]);

  const cardClasses = [
    'compact-card',
    'panel-card-shell',
    itemTypeClass,
    hasCustomCardBackground && 'custom-bg',
    item.is_favorite && 'favorite',
    isSelected && 'selected',
    isMultiSelected && 'multi-selected',
    isFocused && 'keyboard-focused',
    isCopied && 'copied',
  ].filter(Boolean).join(' ');

  const renderHighlightedSnippet = useCallback((text, term) => {
    const normalizedText = typeof text === 'string' ? text : '';
    if (!normalizedText) return null;
    const normalizedTerm = typeof term === 'string' ? term.trim() : '';
    if (!normalizedTerm) return normalizedText;

    const regex = new RegExp(`(${escapeRegExp(normalizedTerm)})`, 'ig');
    const fragments = normalizedText.split(regex);
    if (fragments.length <= 1) return normalizedText;

    return fragments.map((fragment, idx) => {
      if (fragment.toLowerCase() === normalizedTerm.toLowerCase()) {
        return <mark key={`${fragment}-${idx}`}>{fragment}</mark>;
      }
      return <span key={`${fragment}-${idx}`}>{fragment}</span>;
    });
  }, []);

  return (
    <div
      className={cardClasses}
      style={{
        '--timeline-color': timelineColor,
        ...(hasCustomCardBackground ? { '--compact-card-accent': cardBackground.accent } : {}),
      }}
      title={`${formatDate(effectiveTimestamp, i18n.language)} - ${sourceApp}`}
      onDoubleClick={onDoubleClick}
      draggable={!isSelectionMode}
      onDragStart={(e) => {
        if (shouldIgnoreDragStartTarget(e.target, e.currentTarget)) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.setData(INTERNAL_DRAG_MIME, JSON.stringify({ id: item.id }));
        e.dataTransfer.setData('text/plain', item.content || '');
        e.dataTransfer.effectAllowed = 'copyMove';
        draggingSelfRef.current = true;
        document.documentElement.setAttribute('data-internal-drag', 'true');
      }}
      onDragEnd={() => {
        draggingSelfRef.current = false;
        document.documentElement.removeAttribute('data-internal-drag');
      }}
    >
      <div className="compact-card-header panel-card-header">
        {isSelectionMode && (
          <button
            type="button"
            className={`compact-card-select-toggle ${isMultiSelected ? 'checked' : ''}`}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onToggleMultiSelect?.();
            }}
            title={isMultiSelected ? t('multiSelect.unselectItem') : t('multiSelect.selectItem')}
            aria-label={isMultiSelected ? t('multiSelect.unselectItem') : t('multiSelect.selectItem')}
            aria-pressed={isMultiSelected}
          >
            <span className="compact-card-select-indicator">
              {isMultiSelected ? <Check size={10} /> : null}
            </span>
          </button>
        )}
        <div className="compact-card-head-main panel-card-head-main">
          <span className="compact-card-type-icon panel-card-type-icon" aria-hidden="true">
            <CardTypeIcon
              type={item.type_}
              hasCodeLanguage={Boolean(item.code_language)}
              isCurl={isCurl}
              isDateTime={isDateTime}
              hasTranslation={Boolean(translation)}
            />
          </span>
          <span className="compact-card-time panel-card-time">
            {timeLabel}
          </span>
          <span className="compact-card-source panel-card-source" title={sourceApp}>
            {sourceApp}
          </span>
          {item.is_favorite && (
            <div className="compact-card-state panel-card-state">
              <span
                className="compact-card-state-chip panel-card-state-chip favorite"
                title={t('item.favorite')}
                aria-label={t('item.favorite')}
              >
                <Star size={9} fill="currentColor" />
              </span>
            </div>
          )}
        </div>
        <div className="compact-card-badges-wrap" ref={colorPickerRef}>
          <div className="compact-card-badges panel-card-actions panel-card-actions--hover-reveal">
            {onQuickPaste && (
              <button
                type="button"
                className="badge-btn panel-card-action-btn badge-quick-paste"
                draggable={false}
                data-longpress-ignore="true"
                onPointerDown={stopActionPointerDown}
                onMouseDown={stopActionPointerDown}
                onDragStart={preventActionDrag}
                onClick={(e) => {
                  stopActionClick(e);
                  onQuickPaste(item);
                }}
                title={autoPasteOnDoubleClick ? t('history.contextMenu.quickPaste') : t('item.copy')}
                aria-label={autoPasteOnDoubleClick ? t('history.contextMenu.quickPaste') : t('item.copy')}
              >
                {autoPasteOnDoubleClick ? <ClipboardPaste size={10} /> : <Copy size={10} />}
              </button>
            )}
            {canDragOut && (
              <button
                type="button"
                className="badge-btn panel-card-action-btn badge-dragout"
                onMouseDown={handleDragOutMouseDown}
                onClick={stopActionClick}
                title={t('toolbar.dragToApp')}
                aria-label={t('toolbar.dragToApp')}
              >
                <GripVertical size={10} />
              </button>
            )}
            {canOpen && (
              <button
                type="button"
                className="badge-btn panel-card-action-btn badge-open"
                draggable={false}
                data-longpress-ignore="true"
                onPointerDown={stopActionPointerDown}
                onMouseDown={stopActionPointerDown}
                onDragStart={preventActionDrag}
                onClick={(e) => {
                  stopActionClick(e);
                  onOpenItem?.(item);
                }}
                title={item.type_ === 'link' ? t('item.openLink') : t('item.openFile')}
                aria-label={item.type_ === 'link' ? t('item.openLink') : t('item.openFile')}
              >
                <ExternalLink size={10} />
              </button>
            )}
            {(item.type_ === 'file' || item.type_ === 'image') && (
              <button
                type="button"
                className="badge-btn panel-card-action-btn badge-open"
                draggable={false}
                data-longpress-ignore="true"
                onPointerDown={stopActionPointerDown}
                onMouseDown={stopActionPointerDown}
                onDragStart={preventActionDrag}
                onClick={(e) => {
                  stopActionClick(e);
                  onRevealInFolder?.(item);
                }}
                title={t('item.revealInFolder')}
                aria-label={t('item.revealInFolder')}
              >
                <FolderOpen size={10} />
              </button>
            )}
            {translation && (
              <button
                type="button"
                className={`badge-btn panel-card-action-btn badge-translate ${showTranslation ? 'active' : ''}`}
                draggable={false}
                data-longpress-ignore="true"
                onPointerDown={stopActionPointerDown}
                onMouseDown={stopActionPointerDown}
                onDragStart={preventActionDrag}
                onClick={(e) => {
                  stopActionClick(e);
                  setShowTranslation((prev) => !prev);
                }}
                title={showTranslation ? t('item.showOriginal') : t('item.showTranslation')}
                aria-label={showTranslation ? t('item.showOriginal') : t('item.showTranslation')}
              >
                <Languages size={10} />
              </button>
            )}
            {translation && (
              <button
                type="button"
                className="badge-btn panel-card-action-btn badge-copy-trans"
                draggable={false}
                data-longpress-ignore="true"
                onPointerDown={stopActionPointerDown}
                onMouseDown={stopActionPointerDown}
                onDragStart={preventActionDrag}
                onClick={async (e) => {
                  stopActionClick(e);
                  const ok = await handleCopyPlainText(translation.text, 'history');
                  if (!ok || !mountedRef.current) return;
                  setCopiedTranslation(true);
                  if (copyTranslationTimerRef.current) {
                    clearTimeout(copyTranslationTimerRef.current);
                  }
                  copyTranslationTimerRef.current = setTimeout(() => {
                    if (mountedRef.current) {
                      setCopiedTranslation(false);
                    }
                    copyTranslationTimerRef.current = null;
                  }, 1500);
                }}
                title={t('item.copyTranslation')}
                aria-label={t('item.copyTranslation')}
              >
                {copiedTranslation ? <Check size={10} /> : <Copy size={10} />}
              </button>
            )}
            <button
              type="button"
              className={`badge-btn panel-card-action-btn badge-color ${hasCustomCardBackground ? 'tinted' : ''}`}
              draggable={false}
              data-longpress-ignore="true"
              onPointerDown={stopActionPointerDown}
              onMouseDown={stopActionPointerDown}
              onDragStart={preventActionDrag}
              onClick={(e) => {
                stopActionClick(e);
                setShowColorPicker((prev) => !prev);
              }}
              title={t('item.cardBackground.button')}
              aria-label={t('item.cardBackground.button')}
            >
              <Palette size={10} />
            </button>
            <button
              type="button"
              className={`badge-btn panel-card-action-btn badge-fav ${item.is_favorite ? 'active' : ''}`}
              draggable={false}
              data-longpress-ignore="true"
              onPointerDown={stopActionPointerDown}
              onMouseDown={stopActionPointerDown}
              onDragStart={preventActionDrag}
              onClick={(e) => {
                stopActionClick(e);
                onToggleFavorite?.(item);
              }}
              title={item.is_favorite ? t('item.unfavorite') : t('item.favorite')}
              aria-label={item.is_favorite ? t('item.unfavorite') : t('item.favorite')}
            >
              <Star size={10} fill={item.is_favorite ? 'currentColor' : 'none'} />
            </button>
          </div>
          {showColorPicker && (
            <CardColorPicker
              activeBackgroundId={cardBackground.id}
              onSelect={handleBackgroundSelect}
              t={t}
            />
          )}
        </div>
      </div>
      {(searchSources.length > 0 || searchSnippet) && (
        <div className="compact-card-search-context">
          {searchSources.length > 0 && (
            <div className="compact-card-search-sources">
              {searchSources.map((sourceKey) => (
                <span key={sourceKey} className="search-source-chip">
                  {t(`search.matchSource.${sourceKey}`)}
                </span>
              ))}
            </div>
          )}
          {searchSnippet && (
            <div className="compact-card-search-snippet">
              {renderHighlightedSnippet(searchSnippet, searchHighlightTerm)}
            </div>
          )}
        </div>
      )}
      <div className="compact-card-body panel-card-body">
        {isCopied && (
          <div className="copy-success-toast">
            <Check size={16} /> {copyFeedbackKind === 'auto' ? t('item.autoPasted') : t('item.copied')}
          </div>
        )}
        {userNote && (
          <div
            className="compact-card-alias-header panel-card-alias-header"
            title={`${userNote} (${t('item.editNote')} F2)`}
            onClick={(e) => {
              e.stopPropagation();
              onOpenQuickNote?.(item);
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
            }}
          >
            <span className="compact-card-alias-tag">{userNote}</span>
          </div>
        )}
        <CardContentBody
          variant="history"
          item={item}
          isMiniMode={isMiniMode}
          renderableFiles={renderableFiles}
          parsedLink={parsedLink}
          parsedCurl={parsedCurl}
          translation={translation}
          showTranslation={showTranslation}
          translatedPreview={translatedPreview}
          rawContent={rawContent}
          contentToDisplay={contentToDisplay}
          contentPreview={contentPreview}
          isTooLong={isTooLong}
          isContentExpanded={isContentExpanded}
          onToggleExpand={toggleExpand}
          t={t}
        />
      </div>
      {visibleUserTags.length > 0 && (
        <div className="compact-card-footer panel-card-footer">
          <div className="compact-card-tags panel-card-tags">
            {visibleUserTags.map((tag) => (
              <span
                key={tag}
                className="compact-tag panel-card-tag clickable"
                onClick={(e) => { e.stopPropagation(); onTagClick?.(tag); }}
                onDoubleClick={(e) => { e.stopPropagation(); }}
              >
                {tag}
              </span>
            ))}
            {hiddenUserTagsCount > 0 && (
              <span className="compact-tag panel-card-tag more">+{hiddenUserTagsCount}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default memo(CompactCard);
