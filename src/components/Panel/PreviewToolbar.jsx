import { memo, useEffect, useRef, useState } from 'react';
import {
  Bot, Check, Download, Edit2, ExternalLink, FileText, FolderOpen, Mail, MoreHorizontal,
  Palette, RefreshCw, ScanText, Share2, Sparkles, StickyNote, X,
} from 'lucide-react';

function PreviewToolbar({
  t,
  language,
  item,
  isEditingContent,
  isSavingContent = false,
  onCancelEditContent,
  onSaveContent,
  copiedToolbarAction,
  runToolbarCopyAction,
  onCopyPlainText,
  activeTransforms,
  pureColorPreview,
  shouldShowAIButton,
  isGeneratingAI,
  onGenerateAITags,
  showPreviewToast,
  showAIAssistant,
  canUseAIAssistant,
  onToggleAIAssistant,
  shouldShowOpenButton,
  openButtonTitle,
  openFeedback,
  onOpen,
  shouldShowRevealButton,
  onReveal,
  shouldShowSaveImageButton,
  onSaveImageAs,
  emailRelayEnabled,
  emailRelayConfig,
  isSendingEmail,
  onQuickSendEmail,
  onStartEditContent,
  isNoteEditing,
  onToggleNoteEdit,
  onOpenShareModal,
  shouldShowOCRButton,
  isOcrProcessing,
  onTriggerOCR,
}) {
  const [isToolbarCompact, setIsToolbarCompact] = useState(false);
  const [showSecondaryTools, setShowSecondaryTools] = useState(false);
  const toolbarRef = useRef(null);
  const expandedToolbarWidthRef = useRef(0);

  const hasRawPlainTextBtn = Boolean(item.has_raw_formats && item.content);
  const hasPureColorBtns = Boolean(pureColorPreview);
  const hasEmailRelayBtn = Boolean(emailRelayEnabled && emailRelayConfig?.from_address);
  const activeTransformCount = activeTransforms.length;

  // Non-destructive toolbar overflow detection (re-measures whenever dynamic tool buttons change)
  useEffect(() => {
    const toolbarEl = toolbarRef.current;
    if (!toolbarEl) return undefined;

    let rafId = 0;
    const checkToolbarWidth = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const toolbar = toolbarRef.current;
        if (!toolbar) return;

        const availableWidth = toolbar.clientWidth;
        if (!toolbar.classList.contains('compact')) {
          const children = Array.from(toolbar.children);
          const contentWidth = children.reduce((sum, el) => (
            sum + (el instanceof HTMLElement ? el.offsetWidth : 0)
          ), 0) + Math.max(0, children.length - 1) * 6 + 24;
          expandedToolbarWidthRef.current = Math.max(toolbar.scrollWidth, contentWidth);
          const needsCompact = expandedToolbarWidthRef.current > (availableWidth - 10);
          setIsToolbarCompact(needsCompact);
        } else {
          const requiredWidth = expandedToolbarWidthRef.current || 460;
          if (availableWidth > requiredWidth + 24) {
            setIsToolbarCompact(false);
          }
        }
      });
    };

    // Preserve the previously measured expanded width while compact so dynamic button changes
    // never fall back to an arbitrary 460px threshold that can trap narrow panels in compact mode.
    if (!toolbarEl.classList.contains('compact')) {
      expandedToolbarWidthRef.current = 0;
    }
    checkToolbarWidth();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', checkToolbarWidth);
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        window.removeEventListener('resize', checkToolbarWidth);
      };
    }

    const resizeObserver = new ResizeObserver(checkToolbarWidth);
    resizeObserver.observe(toolbarEl);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
    };
  }, [
    item.id,
    isEditingContent,
    activeTransformCount,
    hasRawPlainTextBtn,
    hasPureColorBtns,
    shouldShowAIButton,
    shouldShowOpenButton,
    shouldShowRevealButton,
    shouldShowSaveImageButton,
    hasEmailRelayBtn,
    shouldShowOCRButton,
    language,
  ]);

  const effectiveCompact = !isEditingContent && isToolbarCompact;
  const effectiveShowSecondaryTools = effectiveCompact && showSecondaryTools;

  return (
    <div
      ref={toolbarRef}
      className={`preview-toolbar ${effectiveCompact ? 'compact' : ''} ${effectiveShowSecondaryTools ? 'show-secondary' : ''}`}
    >
      {isEditingContent ? (
        <>
          <span className="preview-toolbar-hint">{t('editModal.saveHint')}</span>
          <button
            type="button"
            className="preview-tool-btn"
            disabled={isSavingContent}
            onClick={(e) => {
              e.stopPropagation();
              onCancelEditContent();
            }}
          >
            <X size={14} />
            <span>{t('panel.cancelEdit')}</span>
          </button>
          <button
            type="button"
            className="preview-tool-btn active"
            disabled={isSavingContent}
            onClick={(e) => {
              e.stopPropagation();
              onSaveContent();
            }}
          >
            <Check size={14} />
            <span>{t('panel.saveContent')}</span>
          </button>
        </>
      ) : (
        <>
          {hasRawPlainTextBtn && (
            <button
              type="button"
              className={`preview-tool-btn secondary ${copiedToolbarAction === 'plain-text' ? 'copied' : ''}`}
              onClick={() => runToolbarCopyAction('plain-text', () => onCopyPlainText(item.content, 'preview'))}
            >
              {copiedToolbarAction === 'plain-text' ? <Check size={14} /> : <FileText size={14} />}
              <span>{copiedToolbarAction === 'plain-text' ? t('item.copied') : t('item.copyPlainText')}</span>
            </button>
          )}
          {activeTransforms.map((rule) => {
            const IconComponent = rule.icon;
            const isCopied = copiedToolbarAction === rule.id;
            return (
              <button
                key={rule.id}
                type="button"
                className={`preview-tool-btn secondary ${isCopied ? 'copied' : ''}`}
                onClick={() => runToolbarCopyAction(
                  rule.id,
                  () => onCopyPlainText(
                    rule.apply(item.content, { language, code_language: item.code_language }),
                    'preview',
                  ),
                )}
                title={t(rule.titleKey)}
              >
                {isCopied ? <Check size={14} /> : <IconComponent size={14} />}
                <span>{isCopied ? t('item.copied') : t(rule.labelKey)}</span>
              </button>
            );
          })}
          {pureColorPreview && (
            <button
              type="button"
              className={`preview-tool-btn secondary color-format ${copiedToolbarAction === 'hex' ? 'copied' : ''}`}
              onClick={() => runToolbarCopyAction('hex', () => onCopyPlainText(pureColorPreview.hex, 'preview'))}
              title={t('item.copyHex')}
            >
              {copiedToolbarAction === 'hex' ? <Check size={14} /> : <Palette size={14} />}
              <span>{t('item.copyHex')}</span>
              <span className="compact-label">HEX</span>
            </button>
          )}
          {pureColorPreview && (
            <button
              type="button"
              className={`preview-tool-btn secondary color-format ${copiedToolbarAction === 'rgb' ? 'copied' : ''}`}
              onClick={() => runToolbarCopyAction('rgb', () => onCopyPlainText(pureColorPreview.rgb, 'preview'))}
              title={t('item.copyRgb')}
            >
              {copiedToolbarAction === 'rgb' ? <Check size={14} /> : <Palette size={14} />}
              <span>{t('item.copyRgb')}</span>
              <span className="compact-label">RGB</span>
            </button>
          )}
          {pureColorPreview && (
            <button
              type="button"
              className={`preview-tool-btn secondary color-format ${copiedToolbarAction === 'hsl' ? 'copied' : ''}`}
              onClick={() => runToolbarCopyAction('hsl', () => onCopyPlainText(pureColorPreview.hsl, 'preview'))}
              title={t('item.copyHsl')}
            >
              {copiedToolbarAction === 'hsl' ? <Check size={14} /> : <Palette size={14} />}
              <span>{t('item.copyHsl')}</span>
              <span className="compact-label">HSL</span>
            </button>
          )}
          {shouldShowAIButton && (
            <button
              type="button"
              className="preview-tool-btn"
              onClick={async () => {
                try {
                  await onGenerateAITags(item);
                } catch (error) {
                  const msg = typeof error === 'string' ? error : String(error?.message || error || t('item.unknown'));
                  showPreviewToast(t('item.aiTagFailed', { error: msg }), 3000);
                }
              }}
              disabled={isGeneratingAI}
            >
              <Sparkles size={14} />
              <span>{isGeneratingAI ? t('item.generating') : t('item.aiTag')}</span>
            </button>
          )}
          <button
            type="button"
            className={`preview-tool-btn ${showAIAssistant ? 'active' : ''}`}
            onClick={onToggleAIAssistant}
            disabled={!canUseAIAssistant}
            title={!canUseAIAssistant ? t('aiAssistant.noInput') : t('aiAssistant.open')}
          >
            <Bot size={14} />
            <span>{t('aiAssistant.open')}</span>
          </button>
          {isToolbarCompact && (
            <button
              type="button"
              className={`preview-tool-btn tool-more-btn ${effectiveShowSecondaryTools ? 'active' : ''}`}
              onClick={() => setShowSecondaryTools((prev) => !prev)}
              title={t('preview.moreActions')}
              aria-pressed={effectiveShowSecondaryTools}
            >
              <MoreHorizontal size={14} />
              <span>{t('preview.moreActions')}</span>
            </button>
          )}
          {shouldShowOpenButton && (
            <button
              type="button"
              className={`preview-tool-btn secondary ${openFeedback === 'open' ? 'clicked-feedback' : ''}`}
              onClick={onOpen}
              title={openButtonTitle}
            >
              {openFeedback === 'open' ? <Check size={14} /> : <ExternalLink size={14} />}
              <span>{openFeedback === 'open' ? t('item.opened') : t('item.open')}</span>
            </button>
          )}
          {shouldShowRevealButton && (
            <button
              type="button"
              className={`preview-tool-btn secondary ${openFeedback === 'reveal' ? 'clicked-feedback' : ''}`}
              onClick={onReveal}
              title={t('item.revealInFolder')}
            >
              {openFeedback === 'reveal' ? <Check size={14} /> : <FolderOpen size={14} />}
              <span>{openFeedback === 'reveal' ? t('item.opened') : t('item.revealInFolder')}</span>
            </button>
          )}
          {shouldShowSaveImageButton && (
            <button
              type="button"
              className="preview-tool-btn secondary"
              onClick={() => onSaveImageAs(item)}
              title={t('item.saveImageAs')}
            >
              <Download size={14} />
              <span>{t('item.saveAs')}</span>
            </button>
          )}
          {hasEmailRelayBtn && (
            <button
              type="button"
              className={`preview-tool-btn secondary email-tool-btn ${isSendingEmail ? 'loading' : ''}`}
              onClick={onQuickSendEmail}
              disabled={isSendingEmail}
              title={t('item.sendToEmailHint', { email: emailRelayConfig.from_address })}
            >
              {isSendingEmail ? <RefreshCw size={14} className="spin-icon" /> : <Mail size={14} />}
              <span>{t('item.sendToEmailBtn')}</span>
            </button>
          )}
          {item.type_ !== 'image' && item.type_ !== 'file' && (
            <button
              type="button"
              className="preview-tool-btn secondary"
              onClick={(e) => {
                e.stopPropagation();
                setShowSecondaryTools(false);
                onStartEditContent();
              }}
            >
              <Edit2 size={14} />
              <span>{t('panel.editContent')}</span>
            </button>
          )}
          <button
            type="button"
            className={`preview-tool-btn secondary ${isNoteEditing ? 'active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleNoteEdit();
            }}
            title={`${item.user_note ? t('item.editNote') : t('item.addNote')} (F2)`}
          >
            <StickyNote size={14} />
            <span>{item.user_note ? t('item.editNote') : t('item.addNote')}</span>
          </button>
          <button
            type="button"
            className="preview-tool-btn secondary"
            onClick={() => onOpenShareModal(item)}
          >
            <Share2 size={14} />
            <span>{t('share.button')}</span>
          </button>
          {shouldShowOCRButton && (
            <button
              type="button"
              className={`preview-tool-btn secondary ocr-tool-btn ${isOcrProcessing ? 'loading' : ''}`}
              onClick={onTriggerOCR}
              disabled={isOcrProcessing}
              title={isOcrProcessing ? t('item.ocrRecognizing') : t('item.recognizeText')}
            >
              {isOcrProcessing ? (
                <RefreshCw size={14} className="spin-icon" />
              ) : (
                <ScanText size={14} />
              )}
              <span>{isOcrProcessing ? t('item.recognizing') : t('item.ocr')}</span>
            </button>
          )}
        </>
      )}
    </div>
  );
}

export default memo(PreviewToolbar);
