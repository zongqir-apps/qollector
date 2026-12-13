import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  Copy,
  FileText,
  Folder,
  GripVertical,
  Languages,
  Palette,
  Star,
} from 'lucide-react';
import {
  formatHistoryCardTime,
  getContentPreview,
  getFileList,
  getFileName,
  getLinkPreviewTitle,
  getRenderTruncatedContent,
  isContentOverRenderThreshold,
  isDateTimeCandidate,
  parseUrl,
} from '../../utils/formatters';
import { isCurlCommand, parseCurl } from '../../utils/curlParser';
import { getImageThumbnail } from '../../utils/imageHelpers';
import { getTranslationFromMetadata } from '../../utils/translationHelpers';
import { getSourceApp, getTags } from '../../utils/tagHelpers';
import {
  CARD_BACKGROUND_DEFAULT_ID,
  getCardBackgroundIdFromMetadata,
  getCardBackgroundPreset,
} from '../../utils/cardBackgrounds';
import { shouldIgnoreCardDoubleClickTarget } from '../../utils/previewInteractionPolicy';
import {
  CardColorPicker,
  CardTranslatedBadge,
  CardTruncationBanner,
  CardTypeIcon,
  FileIconLazy,
  getFileExtension,
  isFolderPath,
  preventActionDrag,
  stopActionClick,
  stopActionPointerDown,
} from '../shared/cardRenderHelpers';

const CodeBlock = lazy(() => import('../CodeBlock/CodeBlock'));

const getUserTags = (item) => getTags(item?.tags).filter((tag) => !tag.startsWith('AI:'));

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
  onCopyTranslation,
}) {
  const { t, i18n } = useTranslation();
  const [showTranslation, setShowTranslation] = useState(false);
  const [copiedTranslation, setCopiedTranslation] = useState(false);
  const [isContentExpanded, setIsContentExpanded] = useState(false);
  const copiedTimerRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const itemTags = useMemo(() => getUserTags(item), [item]);
  const sourceApp = useMemo(() => getSourceApp(item.metadata), [item.metadata]);
  const translation = useMemo(() => getTranslationFromMetadata(item.metadata), [item.metadata]);
  const cardBackground = useMemo(
    () => getCardBackgroundPreset(getCardBackgroundIdFromMetadata(item.metadata)),
    [item.metadata],
  );
  const hasCustomCardBackground = cardBackground.id !== CARD_BACKGROUND_DEFAULT_ID;
  const isCurl = useMemo(
    () => item.type_ === 'text' && Boolean(item.content) && isCurlCommand(item.content),
    [item.type_, item.content],
  );
  const parsedCurl = useMemo(
    () => (isCurl ? parseCurl(item.content) : null),
    [isCurl, item.content],
  );
  const isDateTime = useMemo(
    () => item.type_ === 'text' && Boolean(item.content) && isDateTimeCandidate(item.content),
    [item.type_, item.content],
  );
  const parsedLink = useMemo(
    () => (item.type_ === 'link' ? parseUrl(item.content || '') : null),
    [item.type_, item.content],
  );
  const linkTitle = useMemo(
    () => (parsedLink ? (getLinkPreviewTitle(item) || parsedLink.domain) : ''),
    [parsedLink, item],
  );
  const fileEntries = useMemo(
    () => (item.type_ === 'file' ? getFileList(item.content || '') : []),
    [item.type_, item.content],
  );

  const timeLabel = formatHistoryCardTime(item.updated_at, i18n.language, timeTick, t('item.justNow'));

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
  }, [onCopyTranslation, translation]);

  const handleSelectColor = useCallback((backgroundId) => {
    onBackgroundSelect?.(item, backgroundId);
  }, [item, onBackgroundSelect]);

  const toggleExpand = useCallback(() => {
    setIsContentExpanded((prev) => !prev);
  }, []);

  const rawBodyText = item.content || item.ocr_text || '';
  const isTooLong = isContentOverRenderThreshold(rawBodyText);
  const contentToDisplay = useMemo(() => (
    (!isTooLong || isContentExpanded)
      ? rawBodyText
      : getRenderTruncatedContent(rawBodyText)
  ), [rawBodyText, isTooLong, isContentExpanded]);
  const textPreview = useMemo(() => (
    isContentExpanded
      ? getContentPreview(contentToDisplay, 20000)
      : getContentPreview(contentToDisplay)
  ), [contentToDisplay, isContentExpanded]);
  const translatedPreview = useMemo(
    () => (showTranslation && translation?.text ? getContentPreview(translation.text) : ''),
    [showTranslation, translation],
  );
  const imageOcrPreview = useMemo(
    () => (item.type_ === 'image' && item.ocr_text ? getContentPreview(item.ocr_text, 140) : ''),
    [item.type_, item.ocr_text],
  );

  const userNote = typeof item?.user_note === 'string' ? item.user_note.trim() : '';
  const isPlainTextBody = !(item?.type_ === 'image' && item?.image_paths)
    && item?.type_ !== 'link'
    && item?.type_ !== 'file'
    && !(item?.code_language && item?.content)
    && !(parsedCurl)
    && !(showTranslation && translation?.text);
  const showFooterNote = Boolean(userNote) && !isPlainTextBody;
  const visibleTags = itemTags.slice(0, collectionTagPreviewLimit);
  const hiddenTagsCount = Math.max(itemTags.length - collectionTagPreviewLimit, 0);
  const shouldShowFooter = showFooterNote || (!isMiniMode && itemTags.length > 0);

  const renderTruncationBanner = () => {
    if (!isTooLong) return null;
    const sizeKb = (rawBodyText.length / 1024).toFixed(1);
    return (
      <CardTruncationBanner
        sizeKb={sizeKb}
        isExpanded={isContentExpanded}
        tipText={t('item.contentTooLongCollapsed', { size: sizeKb })}
        expandLabel={t('item.expandFullContent')}
        collapseLabel={t('item.collapseContent')}
        onToggleExpand={toggleExpand}
      />
    );
  };

  const renderBody = () => {
    if (item.type_ === 'image' && item.image_paths) {
      return (
        <div className="collection-card-image panel-card-content-image">
          <img className="panel-card-content-image-media" src={getImageThumbnail(item.image_paths)} alt="" loading="lazy" />
          {imageOcrPreview && (
            <div className="collection-card-image-ocr panel-card-image-ocr">{imageOcrPreview}</div>
          )}
        </div>
      );
    }

    if (parsedLink) {
      return (
        <div className="collection-card-link panel-card-content-link">
          <div className="collection-card-link-title panel-card-link-title">{linkTitle}</div>
          <div className="collection-card-link-meta panel-card-link-meta">{parsedLink.domain}{parsedLink.path || ''}</div>
        </div>
      );
    }

    if (item.type_ === 'file') {
      const visibleCount = isMiniMode ? 1 : 2;
      const visibleFiles = fileEntries.slice(0, visibleCount);
      return (
        <div className="collection-card-files panel-card-content-files">
          {visibleFiles.map((filePath, idx) => {
            const name = getFileName(filePath);
            const isFolder = isFolderPath(filePath);
            const ext = getFileExtension(name);
            return (
              <div key={`${filePath}-${idx}`} className="collection-card-file-item panel-card-file-item">
                {isFolder ? (
                  <Folder size={14} className="file-icon panel-card-file-icon file-icon-folder" />
                ) : (
                  <Suspense fallback={<FileText size={14} className="file-icon panel-card-file-icon" />}>
                    <div className="file-icon panel-card-file-icon">
                      <FileIconLazy extension={ext} />
                    </div>
                  </Suspense>
                )}
                <span className="file-name panel-card-file-name" title={name}>{name}</span>
                {!isFolder && ext && <span className="file-ext panel-card-file-ext">{ext}</span>}
              </div>
            );
          })}
          {fileEntries.length > visibleFiles.length && (
            <div className="collection-card-file-more panel-card-file-more">+{fileEntries.length - visibleFiles.length}</div>
          )}
        </div>
      );
    }

    if (showTranslation && translation?.text) {
      return (
        <div className="collection-card-text panel-card-content-text collection-card-translated">
          <CardTranslatedBadge
            label={t('item.translatedText')}
            sourceLang={translation.source_lang}
            targetLang={translation.target_lang}
          />
          {translatedPreview}
        </div>
      );
    }

    if (item.code_language && item.content) {
      return (
        <div className="compact-card-text-wrapper">
          <Suspense fallback={<div className="collection-card-text panel-card-content-text">{textPreview}</div>}>
            <CodeBlock code={contentToDisplay} language={item.code_language} maxLines={isContentExpanded ? 100 : 3} compact />
          </Suspense>
          {renderTruncationBanner()}
        </div>
      );
    }

    if (parsedCurl) {
      return (
        <div className="compact-card-curl panel-card-content-curl">
          <div className="compact-curl-header">
            <span className={`compact-curl-badge method-${(parsedCurl.method || 'GET').toLowerCase()}`}>
              {parsedCurl.method || 'GET'}
            </span>
            <span className="compact-curl-path" title={parsedCurl.url}>
              {parsedCurl.pathname || '/'}
            </span>
          </div>
          <div className="compact-curl-preview">{textPreview}</div>
          {renderTruncationBanner()}
        </div>
      );
    }

    return (
      <div className="compact-card-text-wrapper">
        <div className={`collection-card-text panel-card-content-text ${isContentExpanded ? 'is-content-expanded' : ''}`.trim()}>
          {userNote && (
            <div
              className="compact-card-alias-header"
              title={`${userNote} (${t('item.editNote')} F2)`}
              draggable={false}
              data-longpress-ignore="true"
              onPointerDown={stopActionPointerDown}
              onMouseDown={stopActionPointerDown}
              onDragStart={preventActionDrag}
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
          {textPreview}
        </div>
        {renderTruncationBanner()}
      </div>
    );
  };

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
        {renderBody()}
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
