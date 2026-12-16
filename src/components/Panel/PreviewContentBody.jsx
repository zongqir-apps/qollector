import { lazy, memo, Suspense, useMemo } from 'react';
import { Check, Copy, FileText, Languages, ScanText, StickyNote, X } from 'lucide-react';
import {
  isContentOverRenderThreshold,
  getRenderTruncatedContent,
  getFileList,
  formatDate,
} from '../../utils/formatters';
import { getImageOriginal } from '../../utils/imageHelpers';
import { getSourceApp } from '../../utils/tagHelpers';
import { getTranslationFromMetadata } from '../../utils/translationHelpers';
import { isLikelyMarkdown } from '../../utils/markdownRenderer';
import NoteDisplay from '../ItemCard/NoteDisplay';
import FilePreviewItem from './FilePreview';
import { TextChunkSplitter } from './TextChunkSplitter';
import MarkdownView from './MarkdownView';

const CurlBox = lazy(() => import('../CurlBox/CurlBox'));
const CodeBlock = lazy(() => import('../CodeBlock/CodeBlock'));

function MarkdownToggleBar({ t, showMarkdownRaw, onToggleRaw }) {
  return (
    <div className="preview-transform-toggle-bar">
      <span className="preview-transform-toggle-hint">
        <FileText size={13} />
        <span>{t('transforms.markdownDoc')}</span>
      </span>
      <div className="preview-transform-pill-group">
        <button
          type="button"
          className={`preview-transform-pill ${!showMarkdownRaw ? 'active' : ''}`}
          onClick={() => onToggleRaw(false)}
        >
          {t('transforms.markdownRender')}
        </button>
        <button
          type="button"
          className={`preview-transform-pill ${showMarkdownRaw ? 'active' : ''}`}
          onClick={() => onToggleRaw(true)}
        >
          {t('transforms.markdownRaw')}
        </button>
      </div>
    </div>
  );
}

function TransformToggleBar({ t, previewableRule, showDecodedView, onToggleDecoded }) {
  const PreviewableIcon = previewableRule.icon;
  return (
    <div className="preview-transform-toggle-bar">
      <span className="preview-transform-toggle-hint">
        <PreviewableIcon size={13} />
        <span>{t(previewableRule.titleKey)}</span>
      </span>
      <div className="preview-transform-pill-group">
        <button
          type="button"
          className={`preview-transform-pill ${!showDecodedView ? 'active' : ''}`}
          onClick={() => onToggleDecoded(false)}
        >
          {t('transforms.viewRaw')}
        </button>
        <button
          type="button"
          className={`preview-transform-pill ${showDecodedView ? 'active' : ''}`}
          onClick={() => onToggleDecoded(true)}
        >
          {t('transforms.viewTransformed')}
        </button>
      </div>
    </div>
  );
}

function PreviewContentBody({
  t,
  language,
  item,
  isMiniMode = false,
  previewBodyRef,
  noteSectionRef,
  contentSelectableRef,
  isCopied,
  pureColorPreview,
  convertedTimestampText,
  aiRetrieval,
  isCurlCandidate,
  isEditingContent,
  setIsEditingContent,
  editContent,
  setEditContent,
  onSaveContent,
  contentToDisplay,
  isPreviewExpanded,
  setIsPreviewExpanded,
  showMarkdownRaw,
  setShowMarkdownRaw,
  previewableRule,
  showDecodedView,
  setShowDecodedView,
  textChunkSplitterEnabled,
  onCopyPlainText,
  showPreviewToast,
  getCopyFailureMessage,
  onContentDoubleClick,
  onContentKeyDown,
  onOpenLightbox,
  isNoteEditing,
  editingNoteId,
  editNote,
  setEditNote,
  startEditNote,
  saveNote,
  cancelNoteEdit,
}) {
  const isContentTooLong = useMemo(
    () => isContentOverRenderThreshold(contentToDisplay),
    [contentToDisplay],
  );
  const safeContentToRender = useMemo(
    () => ((!isContentTooLong || isPreviewExpanded)
      ? contentToDisplay
      : getRenderTruncatedContent(contentToDisplay)),
    [contentToDisplay, isContentTooLong, isPreviewExpanded],
  );
  const translation = useMemo(
    () => getTranslationFromMetadata(item.metadata),
    [item.metadata],
  );
  const isMarkdownText = useMemo(
    () => Boolean(
      item.type_ !== 'image'
      && item.type_ !== 'file'
      && contentToDisplay
      && (item.code_language === 'markdown' || isLikelyMarkdown(contentToDisplay)),
    ),
    [contentToDisplay, item.code_language, item.type_],
  );

  const renderTruncationNotice = () => {
    if (!isContentTooLong) return null;
    const sizeKb = (contentToDisplay.length / 1024).toFixed(1);
    return (
      <div className="preview-truncated-banner">
        <span className="preview-truncated-tip">
          {t('item.contentTooLongCollapsed', { size: sizeKb })}
        </span>
        <button
          type="button"
          className="preview-expand-btn"
          onClick={() => setIsPreviewExpanded((prev) => !prev)}
        >
          {isPreviewExpanded ? t('item.collapseContent') : t('item.expandFullContent')}
        </button>
      </div>
    );
  };

  const renderTranslationCard = () => {
    if (!translation?.text) return null;
    return (
      <div
        className="preview-translation-card"
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <div className="preview-translation-header">
          <div className="preview-translation-title">
            <Languages size={14} />
            <span>{t('item.translatedText')}</span>
            <span className="preview-translation-langs">({translation.source_lang} ➔ {translation.target_lang})</span>
          </div>
          <button
            type="button"
            className="preview-trans-copy-btn"
            onClick={async (e) => {
              e.stopPropagation();
              const ok = await onCopyPlainText(translation.text, 'preview');
              if (ok !== false) {
                showPreviewToast(t('item.translationCopied'), 1500);
              } else if (getCopyFailureMessage) {
                showPreviewToast(getCopyFailureMessage());
              }
            }}
          >
            <Copy size={11} /> {t('item.copyTranslation')}
          </button>
        </div>
        <div className="preview-translation-body">
          {translation.text}
        </div>
      </div>
    );
  };

  const renderContent = () => {
    if (isEditingContent && item.type_ !== 'image' && item.type_ !== 'file') {
      return (
        <textarea
          className="preview-edit-textarea"
          value={editContent}
          onChange={(e) => setEditContent(e.target.value)}
          wrap="soft"
          onKeyDown={(e) => {
            if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.stopPropagation();
              onSaveContent();
            }
            if (e.key === 'Escape') {
              e.stopPropagation();
              e.preventDefault();
              setIsEditingContent(false);
            }
          }}
          autoFocus
        />
      );
    }

    if (isMarkdownText && !showMarkdownRaw) {
      return (
        <div className="preview-text-wrapper">
          {textChunkSplitterEnabled && (
            <TextChunkSplitter
              text={contentToDisplay}
              onCopyChunk={(chunkText) => onCopyPlainText(chunkText, 'preview')}
              showToast={showPreviewToast}
            />
          )}
          <MarkdownToggleBar
            t={t}
            showMarkdownRaw={false}
            onToggleRaw={setShowMarkdownRaw}
          />
          <div
            ref={contentSelectableRef}
            className="preview-markdown-content"
            tabIndex={0}
            onKeyDown={onContentKeyDown}
            title={t('item.doubleClickToCopy')}
          >
            <MarkdownView
              content={contentToDisplay}
              onDoubleClick={onContentDoubleClick}
              onKeyDown={onContentKeyDown}
              tabIndex={-1}
              title={t('item.doubleClickToCopy')}
            />
          </div>
          {renderTranslationCard()}
        </div>
      );
    }

    if (item.code_language && item.content) {
      return (
        <div className="preview-text-wrapper">
          {textChunkSplitterEnabled && (
            <TextChunkSplitter
              text={contentToDisplay}
              onCopyChunk={(chunkText) => onCopyPlainText(chunkText, 'preview')}
              showToast={showPreviewToast}
            />
          )}
          {isMarkdownText && showMarkdownRaw && (
            <MarkdownToggleBar
              t={t}
              showMarkdownRaw
              onToggleRaw={setShowMarkdownRaw}
            />
          )}
          {previewableRule && (
            <TransformToggleBar
              t={t}
              previewableRule={previewableRule}
              showDecodedView={showDecodedView}
              onToggleDecoded={setShowDecodedView}
            />
          )}
          <div
            ref={contentSelectableRef}
            className="preview-code-content"
            onDoubleClick={onContentDoubleClick}
            onKeyDown={onContentKeyDown}
            tabIndex={0}
            title={t('item.doubleClickToCopy')}
          >
            <Suspense fallback={<div className="preview-text-content">{safeContentToRender}</div>}>
              <CodeBlock code={safeContentToRender} language={item.code_language} maxLines={isPreviewExpanded ? 500 : 200} />
            </Suspense>
            {renderTruncationNotice()}
          </div>
          {renderTranslationCard()}
        </div>
      );
    }

    if (item.type_ === 'image' && item.image_paths) {
      const imageSrc = getImageOriginal(item.image_paths);
      return (
        <div
          ref={contentSelectableRef}
          className="preview-image-content"
          onDoubleClick={() => onOpenLightbox(imageSrc)}
          onKeyDown={onContentKeyDown}
          tabIndex={0}
          title={t('item.imageHoverZoomHint')}
        >
          <div className="preview-image-stage">
            <img src={imageSrc} alt="" />
          </div>
          <div className="preview-image-inline-actions">
            <span className="preview-image-inline-hint">{t('item.imageLightboxHint')}</span>
          </div>
          {item.ocr_text && (
            <div
              className="preview-ocr-card"
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <div className="preview-ocr-header">
                <div className="preview-ocr-title">
                  <ScanText size={14} />
                  <span>{t('item.recognizedText')}</span>
                </div>
                <button
                  type="button"
                  className="preview-ocr-copy-btn"
                  onClick={async (e) => {
                    e.stopPropagation();
                    const ok = await onCopyPlainText(item.ocr_text, 'preview');
                    if (ok !== false) {
                      showPreviewToast(t('item.ocrCopied', '识别文本已复制'));
                    } else if (getCopyFailureMessage) {
                      showPreviewToast(getCopyFailureMessage());
                    }
                  }}
                  title={t('item.copyRecognizedText', '复制识别文本')}
                  aria-label={t('item.copyRecognizedText', '复制识别文本')}
                >
                  <Copy size={12} />
                  <span>{t('common.copy', '复制')}</span>
                </button>
              </div>
              <div className="preview-ocr-content">{item.ocr_text}</div>
            </div>
          )}
          {renderTranslationCard()}
        </div>
      );
    }

    if (item.type_ === 'file') {
      const files = getFileList(item.content);
      const allowTextPeek = files.length === 1;
      return (
        <div
          ref={contentSelectableRef}
          className="preview-file-content"
          onKeyDown={onContentKeyDown}
          tabIndex={0}
        >
          {files.map((path, idx) => (
            <FilePreviewItem
              key={`${path.trim()}-${idx}`}
              filePath={path.trim()}
              allowTextPeek={allowTextPeek}
              isMiniMode={isMiniMode}
              onCopyPath={(pathText) => onCopyPlainText(pathText, 'preview')}
              showToast={showPreviewToast}
            />
          ))}
        </div>
      );
    }

    return (
      <div className="preview-text-wrapper">
        {textChunkSplitterEnabled && (
          <TextChunkSplitter
            text={contentToDisplay}
            onCopyChunk={(chunkText) => onCopyPlainText(chunkText, 'preview')}
            showToast={showPreviewToast}
          />
        )}
        {isMarkdownText && showMarkdownRaw && (
          <MarkdownToggleBar
            t={t}
            showMarkdownRaw
            onToggleRaw={setShowMarkdownRaw}
          />
        )}
        {previewableRule && (
          <TransformToggleBar
            t={t}
            previewableRule={previewableRule}
            showDecodedView={showDecodedView}
            onToggleDecoded={setShowDecodedView}
          />
        )}
        <div
          ref={contentSelectableRef}
          className="preview-text-content"
          onDoubleClick={onContentDoubleClick}
          onKeyDown={onContentKeyDown}
          tabIndex={0}
          title={t('item.doubleClickToCopy')}
        >
          {safeContentToRender}
        </div>
        {renderTruncationNotice()}
        {renderTranslationCard()}
      </div>
    );
  };

  return (
    <div
      ref={previewBodyRef}
      className={`preview-body ${isEditingContent ? 'content-editing-mode' : ''} ${isNoteEditing ? 'note-editing-mode' : ''}`}
    >
      <div className={`preview-content-area ${isEditingContent ? 'editing' : ''}`}>
        {isCopied && (
          <div className="copy-success-toast">
            <Check size={16} /> {t('item.copied')}
          </div>
        )}
        {!isEditingContent && pureColorPreview && (
          <div className="preview-color-card">
            <div
              className="preview-color-card-swatch"
              style={{ backgroundColor: pureColorPreview.previewCss }}
            />
            <div className="preview-color-card-values">
              <div className="preview-color-card-row">
                <span className="preview-color-card-label">HEX</span>
                <code>{pureColorPreview.hex}</code>
              </div>
              <div className="preview-color-card-row">
                <span className="preview-color-card-label">RGB</span>
                <code>{pureColorPreview.rgb}</code>
              </div>
              <div className="preview-color-card-row">
                <span className="preview-color-card-label">HSL</span>
                <code>{pureColorPreview.hsl}</code>
              </div>
            </div>
          </div>
        )}
        {!isEditingContent && isCurlCandidate && (
          <Suspense fallback={null}>
            <CurlBox item={item} onFeedback={showPreviewToast} />
          </Suspense>
        )}
        {renderContent()}
      </div>

      {!isEditingContent && (item.user_note || isNoteEditing) && (
        <div
          ref={noteSectionRef}
          className={`preview-note-section ${isNoteEditing ? 'is-editing' : ''} ${item.user_note ? 'has-note' : ''}`}
        >
          {isNoteEditing && (
            <div className="preview-note-header">
              <div className="preview-note-header-title">
                <StickyNote size={14} />
                <span>{item.user_note ? t('item.editNote') : t('item.addNote')}</span>
              </div>
              <div className="preview-note-header-actions">
                <span className="preview-note-header-hint">{t('edit.noteScrollHint', '往上滚动可查看原文')}</span>
                <button
                  type="button"
                  className="preview-note-close-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    cancelNoteEdit();
                  }}
                  title={t('common.cancel')}
                  aria-label={t('common.cancel')}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}
          <NoteDisplay
            item={item}
            editingNoteId={editingNoteId}
            editNote={editNote}
            onEditNoteChange={setEditNote}
            onStartEditNote={startEditNote}
            onSaveNote={saveNote}
            onCancelNoteEdit={cancelNoteEdit}
            variant="preview"
          />
        </div>
      )}

      {!isEditingContent && !isNoteEditing && (
        <div className="preview-meta">
          {pureColorPreview && (
            <span className="preview-meta-color">
              <span
                className="preview-meta-color-swatch"
                style={{ backgroundColor: pureColorPreview.previewCss }}
              />
              <span className="preview-meta-color-text">{pureColorPreview.hex}</span>
            </span>
          )}
          {convertedTimestampText && (
            <span className="preview-meta-timestamp">
              {t('item.timestampConverted')}: {convertedTimestampText}
            </span>
          )}
          <span className="preview-meta-time">{formatDate(item.updated_at, language)}</span>
          <span className="preview-meta-source">{getSourceApp(item.metadata)}</span>
          {aiRetrieval?.summary && (
            <span
              className="preview-meta-ai-summary"
              title={aiRetrieval.queries?.length ? aiRetrieval.queries.join(' | ') : aiRetrieval.summary}
            >
              <span className="preview-meta-ai-summary-text">{aiRetrieval.summary}</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export default memo(PreviewContentBody);
