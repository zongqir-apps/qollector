import { lazy, memo, Suspense } from 'react';
import { FileText, Folder, Link } from 'lucide-react';
import { getFileName } from '../../utils/formatters';
import { getImageThumbnail } from '../../utils/imageHelpers';
import {
  CardTranslatedBadge,
  CardTruncationBanner,
  FileIconLazy,
  getFileExtension,
  isFolderPath,
  preventActionDrag,
  stopActionPointerDown,
} from './cardRenderHelpers';

const CodeBlock = lazy(() => import('../CodeBlock/CodeBlock'));

/**
 * Shared rich card body renderer for both History (`variant="history"`)
 * and Collection (`variant="collection"`) cards.
 */
function CardContentBody({
  variant = 'history',
  item,
  isMiniMode = false,
  renderableFiles = [],
  parsedLink = null,
  parsedCurl = null,
  translation = null,
  showTranslation = false,
  translatedPreview = '',
  imageOcrPreview = '',
  rawContent = '',
  contentToDisplay = '',
  contentPreview = '',
  isTooLong = false,
  isContentExpanded = false,
  onToggleExpand,
  inlineUserNote = '',
  onOpenQuickNote = undefined,
  t,
}) {
  const isCollection = variant === 'collection';
  const prefix = isCollection ? 'collection-card' : 'compact-card';

  const truncationBanner = isTooLong ? (
    <CardTruncationBanner
      sizeKb={(rawContent.length / 1024).toFixed(1)}
      isExpanded={isContentExpanded}
      tipText={t('item.contentTooLongCollapsed', { size: (rawContent.length / 1024).toFixed(1) })}
      expandLabel={t('item.expandFullContent')}
      collapseLabel={t('item.collapseContent')}
      onToggleExpand={onToggleExpand}
    />
  ) : null;

  if (renderableFiles.length > 0) {
    const visibleCount = isMiniMode ? 1 : 2;
    const visibleFiles = renderableFiles.slice(0, visibleCount);
    const fileIconClass = isCollection
      ? 'file-icon panel-card-file-icon'
      : 'compact-card-file-icon panel-card-file-icon';
    const fileNameClass = isCollection
      ? 'file-name panel-card-file-name'
      : 'compact-card-file-name panel-card-file-name';
    const fileExtClass = isCollection
      ? 'file-ext panel-card-file-ext'
      : 'compact-card-file-ext panel-card-file-ext';

    return (
      <div className={`${prefix}-files panel-card-content-files`}>
        {visibleFiles.map((filePath, idx) => {
          const name = getFileName(filePath);
          const isFolder = isFolderPath(filePath);
          const ext = getFileExtension(name);
          return (
            <div key={`${filePath}-${idx}`} className={`${prefix}-file-item panel-card-file-item`}>
              {isFolder ? (
                <Folder size={14} className={`${fileIconClass} file-icon-folder`} />
              ) : (
                <Suspense fallback={<FileText size={14} className={fileIconClass} />}>
                  <span className={fileIconClass}>
                    <FileIconLazy extension={ext} />
                  </span>
                </Suspense>
              )}
              <span className={fileNameClass} title={name}>{name}</span>
              {!isFolder && ext && <span className={fileExtClass}>{ext}</span>}
            </div>
          );
        })}
        {renderableFiles.length > visibleFiles.length && (
          <div className={`${prefix}-file-more panel-card-file-more`}>+{renderableFiles.length - visibleFiles.length}</div>
        )}
      </div>
    );
  }

  if (item.type_ === 'image' && item.image_paths) {
    return (
      <div className={`${prefix}-image panel-card-content-image`}>
        <img
          className="panel-card-content-image-media"
          src={getImageThumbnail(item.image_paths)}
          alt=""
          loading="lazy"
          draggable={false}
        />
        {isCollection && imageOcrPreview && (
          <div className="collection-card-image-ocr panel-card-image-ocr">{imageOcrPreview}</div>
        )}
      </div>
    );
  }

  if (parsedLink) {
    if (isCollection) {
      return (
        <div className="collection-card-link panel-card-content-link">
          <div className="collection-card-link-title panel-card-link-title">{parsedLink.title || parsedLink.domain}</div>
          <div className="collection-card-link-meta panel-card-link-meta">{parsedLink.domain}{parsedLink.path || ''}</div>
        </div>
      );
    }
    return (
      <div className="compact-card-link panel-card-content-link">
        {parsedLink.favicon ? (
          <img
            className="compact-link-favicon"
            src={parsedLink.favicon}
            alt=""
            loading="lazy"
            draggable={false}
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
      <div className={`${prefix}-text panel-card-content-text ${prefix}-translated`}>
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
        <Suspense fallback={<div className={`${prefix}-text panel-card-content-text`}>{contentPreview}</div>}>
          <CodeBlock code={contentToDisplay} language={item.code_language} maxLines={isContentExpanded ? 100 : 3} compact />
        </Suspense>
        {truncationBanner}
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
        {truncationBanner}
      </div>
    );
  }

  return (
    <div className="compact-card-text-wrapper">
      <div className={`${prefix}-text panel-card-content-text ${isContentExpanded ? 'is-content-expanded' : ''}`.trim()}>
        {inlineUserNote && (
          <div
            className="compact-card-alias-header"
            title={`${inlineUserNote} (${t('item.editNote')} F2)`}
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
            <span className="compact-card-alias-tag">{inlineUserNote}</span>
          </div>
        )}
        {contentPreview}
      </div>
      {truncationBanner}
    </div>
  );
}

export default memo(CardContentBody);
