import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  ClipboardPaste,
  Copy,
  GripVertical,
  Languages,
  Palette,
  Star,
} from 'lucide-react';
import useAppStore from '../../store/useAppStore';
import { shouldIgnoreCardDoubleClickTarget } from '../../utils/previewInteractionPolicy';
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

function CollectionCard({
  item,
  index,
  isMiniMode,
  timeTick,
  isActive,
  isSelected,
  selectionClassName,
  isSortMode,
  isSortAnchor,
  isColorPickerOpen,
  selectedCollectionTagSet,
  collectionTagPreviewLimit,
  registerCardRef,
  colorPickerRef,
  onCardClick,
  onCardDoubleClick,
  onCardContextMenu,
  onCardKeyDown,
  onCardPointerDown,
  onCardPointerMove,
  onCardPointerUp,
  onToggleFavorite,
  onToggleColorPicker,
  onBackgroundSelect,
  onToggleRailTag,
  onOpenQuickNote,
  onQuickPaste,
  onCopyTranslation,
}) {
  const { t, i18n } = useTranslation();
  const autoPasteOnDoubleClick = useAppStore((s) => s.autoPasteOnDoubleClick);
  const copyFeedbackKind = useAppStore((s) => (
    s.copiedItemId === item.id && s.copyFeedbackSource === 'collection'
      ? (s.lastCopyWasAutoPaste ? 'auto' : 'copied')
      : null
  ));
  const isCopied = copyFeedbackKind !== null;

  const [showTranslation, setShowTranslation] = useState(false);
  const [copiedTranslation, setCopiedTranslation] = useState(false);
  const [isContentExpanded, setIsContentExpanded] = useState(false);
  const copiedTimerRef = useRef(null);
  const mountedRef = useIsMounted();

  useEffect(() => () => {
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, []);

  const viewModel = useCardViewModel({
    item,
    language: i18n.language,
    timeTick,
    justNowLabel: t('item.justNow'),
    isContentExpanded,
    showTranslation,
    includeLegacyExplorerFiles: false,
    fallbackToOcrText: true,
  });

  const {
    timeLabel,
    translation,
    sourceApp,
    userTags: itemTags,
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
    imageOcrPreview,
    userNote,
  } = viewModel;

  const handleCardRef = useCallback((node) => {
    registerCardRef?.(item.id, node);
  }, [registerCardRef, item.id]);

  const handlePointerDownCapture = useCallback((event) => {
    if (shouldIgnoreCardDoubleClickTarget(event.target, event.currentTarget)) {
      event.stopPropagation();
    }
  }, []);

  const handleClick = useCallback((event) => {
    onCardClick?.(item, event);
  }, [onCardClick, item]);

  const handleDoubleClick = useCallback((event) => {
    onCardDoubleClick?.(item, event);
  }, [onCardDoubleClick, item]);

  const handleContextMenu = useCallback((event) => {
    onCardContextMenu?.(item, index, event);
  }, [onCardContextMenu, item, index]);

  const handleKeyDown = useCallback((event) => {
    onCardKeyDown?.(item, index, event);
  }, [onCardKeyDown, item, index]);

  const handlePointerDown = useCallback((event) => {
    onCardPointerDown?.(item, event);
  }, [onCardPointerDown, item]);

  const handleCopyTranslatedClick = useCallback(async (event) => {
    stopActionClick(event);
    if (!translation?.text) return;
    const ok = await onCopyTranslation?.(translation.text);
    if (!ok || !mountedRef.current) return;
    setCopiedTranslation(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      if (mountedRef.current) {
        setCopiedTranslation(false);
      }
      copiedTimerRef.current = null;
    }, 1500);
  }, [mountedRef, onCopyTranslation, translation]);

  const handleSelectColor = useCallback((backgroundId) => {
    onBackgroundSelect?.(item, backgroundId);
  }, [item, onBackgroundSelect]);

  const toggleExpand = useCallback(() => {
    setIsContentExpanded((prev) => !prev);
  }, []);

  const isPlainTextBody = !(item?.type_ === 'image' && item?.image_paths)
    && !parsedLink
    && renderableFiles.length === 0
    && !(item?.code_language && item?.content)
    && !parsedCurl
    && !(showTranslation && translation?.text);
  const showFooterNote = Boolean(userNote) && !isPlainTextBody;
  const visibleTags = itemTags.slice(0, collectionTagPreviewLimit);
  const hiddenTagsCount = Math.max(itemTags.length - collectionTagPreviewLimit, 0);
  const shouldShowFooter = showFooterNote || (!isMiniMode && itemTags.length > 0);

  return (
    <article
      ref={handleCardRef}
      data-item-id={item.id}
      className={[
        'collection-card',
        'panel-card-shell',
        'list-mode',
        isActive && 'active',
        selectionClassName,
        isSortMode && 'sort-mode',
        isSortMode && isSortAnchor && 'sort-anchor',
        hasCustomCardBackground && 'custom-bg',
        isCopied && 'copied',
      ].filter(Boolean).join(' ')}
      style={hasCustomCardBackground ? { '--collection-card-accent': cardBackground.accent } : undefined}
      role="button"
      tabIndex={0}
      aria-label={t('collection.activeCardHint')}
      aria-pressed={isActive || isSelected}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      onKeyDown={handleKeyDown}
      onPointerDownCapture={handlePointerDownCapture}
      onPointerDown={handlePointerDown}
      onPointerMove={onCardPointerMove}
      onPointerUp={onCardPointerUp}
      onPointerCancel={onCardPointerUp}
      onPointerLeave={onCardPointerUp}
    >
      <div className="collection-card-head panel-card-header">
        <div className="collection-card-head-left panel-card-head-main">
          {isSortMode && (
            <span className="collection-sort-grip" aria-hidden="true" title={t('collection.dragHandle')}>
              <GripVertical size={12} />
            </span>
          )}
          <span className="collection-card-type-icon panel-card-type-icon" aria-hidden="true">
            <CardTypeIcon
              type={item.type_}
              hasCodeLanguage={Boolean(item.code_language)}
              isCurl={isCurl}
              isDateTime={isDateTime}
              hasTranslation={Boolean(translation)}
            />
          </span>
          <div className="collection-card-meta panel-card-meta">
            <span className="collection-card-time panel-card-time">{timeLabel}</span>
            {sourceApp && (
              <span className="collection-card-source panel-card-source" title={sourceApp}>{sourceApp}</span>
            )}
          </div>
        </div>
        <div
          className="collection-card-actions panel-card-actions panel-card-actions--hover-reveal"
          ref={isColorPickerOpen ? colorPickerRef : null}
        >
          {onQuickPaste && (
            <button
              type="button"
              className="panel-card-action-btn quick-paste"
              draggable={false}
              data-longpress-ignore="true"
              onPointerDown={stopActionPointerDown}
              onMouseDown={stopActionPointerDown}
              onDragStart={preventActionDrag}
              onClick={(event) => {
                stopActionClick(event);
                onQuickPaste(item);
              }}
              title={autoPasteOnDoubleClick ? t('history.contextMenu.quickPaste') : t('item.copy')}
              aria-label={autoPasteOnDoubleClick ? t('history.contextMenu.quickPaste') : t('item.copy')}
            >
              {autoPasteOnDoubleClick ? <ClipboardPaste size={12} /> : <Copy size={12} />}
            </button>
          )}
          {translation && (
            <button
              type="button"
              className={`panel-card-action-btn ${showTranslation ? 'is-active translate' : 'translate'}`}
              draggable={false}
              data-longpress-ignore="true"
              onPointerDown={stopActionPointerDown}
              onMouseDown={stopActionPointerDown}
              onDragStart={preventActionDrag}
              onClick={(event) => {
                stopActionClick(event);
                setShowTranslation((prev) => !prev);
              }}
              title={showTranslation ? t('item.showOriginal') : t('item.showTranslation')}
              aria-label={showTranslation ? t('item.showOriginal') : t('item.showTranslation')}
            >
              <Languages size={12} />
            </button>
          )}
          {translation && (
            <button
              type="button"
              className="panel-card-action-btn copy-trans"
              draggable={false}
              data-longpress-ignore="true"
              onPointerDown={stopActionPointerDown}
              onMouseDown={stopActionPointerDown}
              onDragStart={preventActionDrag}
              onClick={handleCopyTranslatedClick}
              title={t('item.copyTranslation')}
              aria-label={t('item.copyTranslation')}
            >
              {copiedTranslation ? <Check size={12} /> : <Copy size={12} />}
            </button>
          )}
          <button
            type="button"
            className={`panel-card-action-btn ${item.is_favorite ? 'is-active favorite' : 'favorite'}`}
            draggable={false}
            data-longpress-ignore="true"
            onPointerDown={stopActionPointerDown}
            onMouseDown={stopActionPointerDown}
            onDragStart={preventActionDrag}
            onClick={(event) => {
              stopActionClick(event);
              void onToggleFavorite?.(item);
            }}
            title={item.is_favorite ? t('item.unfavorite') : t('item.favorite')}
            aria-label={item.is_favorite ? t('item.unfavorite') : t('item.favorite')}
          >
            <Star size={12} fill={item.is_favorite ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            className={`panel-card-action-btn ${hasCustomCardBackground ? 'is-active color' : 'color'}`}
            draggable={false}
            data-longpress-ignore="true"
            onPointerDown={stopActionPointerDown}
            onMouseDown={stopActionPointerDown}
            onDragStart={preventActionDrag}
            onClick={(event) => {
              stopActionClick(event);
              onToggleColorPicker?.(item.id);
            }}
            title={t('item.cardBackground.button')}
            aria-label={t('item.cardBackground.button')}
          >
            <Palette size={12} />
          </button>
          {isColorPickerOpen && (
            <CardColorPicker
              activeBackgroundId={cardBackground.id}
              onSelect={handleSelectColor}
              t={t}
            />
          )}
        </div>
      </div>
      <div className="collection-card-body panel-card-body">
        {isCopied && (
          <div className="copy-success-toast">
            <Check size={16} /> {copyFeedbackKind === 'auto' ? t('item.autoPasted') : t('item.copied')}
          </div>
        )}
        <CardContentBody
          variant="collection"
          item={item}
          isMiniMode={isMiniMode}
          renderableFiles={renderableFiles}
          parsedLink={parsedLink}
          parsedCurl={parsedCurl}
          translation={translation}
          showTranslation={showTranslation}
          translatedPreview={translatedPreview}
          imageOcrPreview={imageOcrPreview}
          rawContent={rawContent}
          contentToDisplay={contentToDisplay}
          contentPreview={contentPreview}
          isTooLong={isTooLong}
          isContentExpanded={isContentExpanded}
          onToggleExpand={toggleExpand}
          inlineUserNote={isPlainTextBody ? userNote : ''}
          onOpenQuickNote={onOpenQuickNote}
          t={t}
        />
      </div>
      {shouldShowFooter && (
        <div className="collection-card-footer panel-card-footer">
          {showFooterNote && (
            <div
              className="collection-card-note panel-card-note"
              title={`${userNote} (${t('item.editNote')} F2)`}
              draggable={false}
              data-longpress-ignore="true"
              onPointerDown={stopActionPointerDown}
              onMouseDown={stopActionPointerDown}
              onDragStart={preventActionDrag}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onOpenQuickNote?.(item);
              }}
            >
              {userNote}
            </div>
          )}
          {!isMiniMode && visibleTags.length > 0 && (
            <div className="collection-card-tags panel-card-tags">
              {visibleTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`collection-card-tag panel-card-tag ${selectedCollectionTagSet.has(tag) ? 'active' : ''}`}
                  draggable={false}
                  data-longpress-ignore="true"
                  onPointerDown={stopActionPointerDown}
                  onMouseDown={stopActionPointerDown}
                  onDragStart={preventActionDrag}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleRailTag?.(tag);
                  }}
                >
                  {tag}
                </button>
              ))}
              {hiddenTagsCount > 0 && (
                <span className="collection-card-tag panel-card-tag more">+{hiddenTagsCount}</span>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export default memo(CollectionCard);
