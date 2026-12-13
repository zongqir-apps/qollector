import { memo, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Star,
  FileText,
  Folder,
  Link,
  GripVertical,
  ExternalLink,
  Check,
  FolderOpen,
  Palette,
  Languages,
  Copy,
} from 'lucide-react';
import {
  formatDate,
  formatHistoryCardTime,
  getTimelineColor,
  getContentPreview,
  isContentOverRenderThreshold,
  getRenderTruncatedContent,
  getFileName,
  getFileList,
  parseUrl,
  getLinkPreviewTitle,
  isDateTimeCandidate,
} from '../../utils/formatters';
import { isCurlCommand, parseCurl } from '../../utils/curlParser';
import { getSourceApp, getTags } from '../../utils/tagHelpers';
import { getImageThumbnail } from '../../utils/imageHelpers';
import { getCardTagPreviewLimit } from '../../utils/cardDensity';
import {
  CARD_BACKGROUND_DEFAULT_ID,
  getCardBackgroundIdFromMetadata,
  getCardBackgroundPreset,
} from '../../utils/cardBackgrounds';
import { getTranslationFromMetadata } from '../../utils/translationHelpers';
import useAppStore from '../../store/useAppStore';
import { INTERNAL_DRAG_MIME } from '../../constants/dragDrop';
import { shouldIgnoreDragStartTarget } from '../../utils/previewInteractionPolicy';
import {
  CardColorPicker,
  CardTranslatedBadge,
  CardTruncationBanner,
  CardTypeIcon,
  FileIconLazy,
  getFileExtension,
  isFolderPath,
  looksLikeFileLine,
  preventActionDrag,
  stopActionClick,
  stopActionPointerDown,
} from '../shared/cardRenderHelpers';

const CodeBlock = lazy(() => import('../CodeBlock/CodeBlock'));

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
  const handleCopyPlainText = useAppStore((s) => s.handleCopyPlainText);
  // Row-scoped atomic selectors: only the affected row re-renders on copy/focus/preview change.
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
  const mountedRef = useRef(true);

  const translation = useMemo(() => getTranslationFromMetadata(item.metadata), [item.metadata]);
  const timelineColor = getTimelineColor(item.updated_at);
  const timeLabel = formatHistoryCardTime(
    item.updated_at,
    i18n.language,
    timeTick,
    t('item.justNow'),
  );
  const sourceApp = useMemo(() => getSourceApp(item.metadata), [item.metadata]);
  const userTags = useMemo(
    () => getTags(item.tags).filter((tag) => !tag.startsWith('AI:')),
    [item.tags],
  );
  const tagPreviewLimit = getCardTagPreviewLimit('history', { isMiniMode });
  const visibleUserTags = useMemo(
    () => userTags.slice(0, tagPreviewLimit),
    [userTags, tagPreviewLimit],
  );
  const hiddenUserTagsCount = Math.max(userTags.length - tagPreviewLimit, 0);
  const isCurl = useMemo(() => {
    if (item.type_ !== 'text' || !item.content) return false;
    return isCurlCommand(item.content);
  }, [item.type_, item.content]);
  const parsedCurl = useMemo(
    () => (isCurl ? parseCurl(item.content) : null),
    [isCurl, item.content],
  );
  const isDateTime = useMemo(() => {
    if (item.type_ !== 'text' || !item.content) return false;
    return isDateTimeCandidate(item.content);
  }, [item.type_, item.content]);
  const parsedLink = useMemo(() => {
    if (item.type_ !== 'link') return null;
    const parsed = parseUrl(item.content);
    if (!parsed) return null;
    const title = getLinkPreviewTitle(item);
    let decodedPath = parsed.path;
    try {
      decodedPath = parsed.path ? decodeURIComponent(parsed.path) : '';
    } catch {
      decodedPath = parsed.path;
    }
    return { ...parsed, title, decodedPath };
  }, [item]);
  const renderableFiles = useMemo(() => {
    if (item.type_ === 'file') {
      return getFileList(item.content || '');
    }
    // Compatibility: some old Windows Explorer captures were stored as text.
    if (item.type_ !== 'text') return [];
    const source = String(sourceApp || '').toLowerCase();
    const likelyFileSource = source.includes('windows')
      || source.includes('explorer')
      || source.includes('finder')
      || source.includes('file manager')
      || source.includes('文件资源管理器');
    if (!likelyFileSource) return [];

    const lines = getFileList(item.content || '');
    if (lines.length === 0) return [];
    const fileLikeCount = lines.reduce((count, line) => (
      count + (looksLikeFileLine(line) ? 1 : 0)
    ), 0);
    if (fileLikeCount === 0) return [];
    if (lines.length === 1 && fileLikeCount !== 1) return [];
    if (lines.length > 1 && fileLikeCount < Math.ceil(lines.length / 2)) return [];
    return lines;
  }, [item.type_, item.content, sourceApp]);

  const rawContent = item.content || '';
  const isTooLong = isContentOverRenderThreshold(rawContent);
  const contentToDisplay = useMemo(() => (
    (!isTooLong || isContentExpanded)
      ? rawContent
      : getRenderTruncatedContent(rawContent)
  ), [rawContent, isTooLong, isContentExpanded]);
  const contentPreview = useMemo(() => (
    isContentExpanded
      ? getContentPreview(contentToDisplay, 20000)
      : getContentPreview(contentToDisplay)
  ), [contentToDisplay, isContentExpanded]);
  const translatedPreview = useMemo(
    () => (showTranslation && translation?.text ? getContentPreview(translation.text) : ''),
    [showTranslation, translation],
  );

  const userNote = typeof item.user_note === 'string' ? item.user_note.trim() : '';
  const canDragOut = supportsNativeExternalDrag
    && (
      item.type_ === 'file'
      || item.type_ === 'image'
      || (item.type_ === 'text' && typeof item.content === 'string' && item.content.trim().length > 0)
    );
  const canOpen = item.type_ === 'link' || item.type_ === 'file';
  const cardBackground = useMemo(
    () => getCardBackgroundPreset(getCardBackgroundIdFromMetadata(item.metadata)),
    [item.metadata],
  );
  const hasCustomCardBackground = cardBackground.id !== CARD_BACKGROUND_DEFAULT_ID;
  const itemTypeClass = item.code_language ? 'type-code' : `type-${item.type_ || 'text'}`;
  const searchSources = Array.isArray(searchExplain?.sources) ? searchExplain.sources : [];
  const searchSnippet = typeof searchExplain?.snippet === 'string' ? searchExplain.snippet : '';
  const searchHighlightTerm = typeof searchExplain?.highlightTerm === 'string' ? searchExplain.highlightTerm : '';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTranslationTimerRef.current) {
        clearTimeout(copyTranslationTimerRef.current);
        copyTranslationTimerRef.current = null;
      }
      if (dragOutCleanupRef.current) {
        dragOutCleanupRef.current();
        dragOutCleanupRef.current = null;
      }
    };
  }, []);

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

  const renderTruncationBanner = () => {
    if (!isTooLong) return null;
    const sizeKb = (rawContent.length / 1024).toFixed(1);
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

  const renderContent = () => {
    if (renderableFiles.length > 0) {
      const visibleCount = isMiniMode ? 1 : 2;
      const visibleFiles = renderableFiles.slice(0, visibleCount);
      return (
        <div className="compact-card-files panel-card-content-files">
          {visibleFiles.map((filePath, idx) => {
            const name = getFileName(filePath);
            const isFolder = isFolderPath(filePath);
            const ext = getFileExtension(name);
            return (
              <div key={`${filePath}-${idx}`} className="compact-card-file-item panel-card-file-item">
                {isFolder ? (
                  <Folder size={14} className="compact-card-file-icon panel-card-file-icon file-icon-folder" />
                ) : (
                  <Suspense fallback={<FileText size={14} className="compact-card-file-icon panel-card-file-icon" />}>
                    <span className="compact-card-file-icon panel-card-file-icon">
                      <FileIconLazy extension={ext} />
                    </span>
                  </Suspense>
                )}
                <span className="compact-card-file-name panel-card-file-name" title={name}>{name}</span>
                {!isFolder && ext && <span className="compact-card-file-ext panel-card-file-ext">{ext}</span>}
              </div>
            );
          })}
          {renderableFiles.length > visibleCount && (
            <div className="compact-card-file-more panel-card-file-more">+{renderableFiles.length - visibleCount}</div>
          )}
        </div>
      );
    }

    if (item.type_ === 'image' && item.image_paths) {
      return (
        <div className="compact-card-image panel-card-content-image">
          <img
            className="panel-card-content-image-media"
            src={getImageThumbnail(item.image_paths)}
            alt=""
            loading="lazy"
          />
        </div>
      );
    }

    if (parsedLink) {
      return (
        <div className="compact-card-link panel-card-content-link">
          {parsedLink.favicon ? (
            <img
              className="compact-link-favicon"
              src={parsedLink.favicon}
              alt=""
              loading="lazy"
              onError={(e) => {
                const img = e.currentTarget;
                if (img) img.style.display = 'none';
                const fallback = img?.nextElementSibling;
                if (fallback instanceof HTMLElement) {
                  fallback.style.display = 'inline';
                }
              }}
            />
          ) : null}
          <Link
            size={14}
            className="compact-link-fallback"
            style={parsedLink.favicon ? { display: 'none' } : undefined}
          />
          <div className="compact-link-info">
            <span className="compact-link-title panel-card-link-title">{parsedLink.title || parsedLink.domain}</span>
            <span className="compact-link-domain panel-card-link-meta">{parsedLink.domain}</span>
            {parsedLink.decodedPath && <span className="compact-link-path panel-card-link-aux">{parsedLink.decodedPath}</span>}
          </div>
        </div>
      );
    }

    if (showTranslation && translation?.text) {
      return (
        <div className="compact-card-text panel-card-content-text compact-card-translated">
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
          <Suspense fallback={<div className="compact-card-text panel-card-content-text">{contentPreview}</div>}>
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
          <div className="compact-curl-preview">
            {contentPreview}
          </div>
          {renderTruncationBanner()}
        </div>
      );
    }

    return (
      <div className="compact-card-text-wrapper">
        <div className={`compact-card-text panel-card-content-text ${isContentExpanded ? 'is-content-expanded' : ''}`.trim()}>
          {contentPreview}
        </div>
        {renderTruncationBanner()}
      </div>
    );
  };

  return (
    <div
      className={cardClasses}
      style={{
        '--timeline-color': timelineColor,
        ...(hasCustomCardBackground ? { '--compact-card-accent': cardBackground.accent } : {}),
      }}
      title={`${formatDate(item.updated_at, i18n.language)} - ${sourceApp}`}
      onDoubleClick={onDoubleClick}
      draggable={!isSelectionMode}
      onDragStart={(e) => {
        if (shouldIgnoreDragStartTarget(e.target)) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.setData(INTERNAL_DRAG_MIME, JSON.stringify({ id: item.id }));
        e.dataTransfer.setData('text/plain', item.content || '');
        e.dataTransfer.effectAllowed = 'copyMove';
        document.documentElement.setAttribute('data-internal-drag', 'true');
      }}
      onDragEnd={() => {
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
              hasCodeLanguage={!!item.code_language}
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
        {renderContent()}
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
