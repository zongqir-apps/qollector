import { useState, useCallback, useMemo, useEffect, useRef, lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import { ArrowLeft, Inbox } from 'lucide-react';
import useAppStore from '../../store/useAppStore';
import { hydrateItemIfNeeded } from '../../store/modules/itemHydration';
import {
  extractOpenableUrls,
  extractOpenableFilePaths,
  detectTimestampCandidate,
  formatTimestampCandidate,
  isDateTimeCandidate,
  parsePureColorText,
} from '../../utils/formatters';
import { getTags, hasReservedTagPrefix, parseSystemTag } from '../../utils/tagHelpers';
import { getAiRetrievalFromMetadata } from '../../utils/filenameNaming';
import ImageLightbox from '../ImageLightbox/ImageLightbox';
import { isCurlCommand } from '../../utils/curlParser';
import { resolveMatchingTransforms } from '../../utils/transforms/index.js';
import { sendClipboardItemViaEmail } from '../../services/emailRelayService';
import useBackendUserTags from '../../hooks/useBackendUserTags';
import useIsMounted from '../hooks/useIsMounted';
import usePreviewHydratedItem from './hooks/usePreviewHydratedItem';
import usePreviewKeyboardShortcuts from './hooks/usePreviewKeyboardShortcuts';
import PreviewHeaderNav from './PreviewHeaderNav';
import PreviewContentBody from './PreviewContentBody';
import PreviewToolbar from './PreviewToolbar';

const AIAssistantWorkspace = lazy(() => import('../../features/ai-assistant/components/AIAssistantWorkspace'));

function PreviewPanel() {
  const { t } = useTranslation();
  const backFromPreview = useAppStore((s) => s.backFromPreview);
  const setRightPanelEnabled = useAppStore((s) => s.setRightPanelEnabled);
  const item = usePreviewHydratedItem();

  const handleEmptyBack = useCallback(() => {
    backFromPreview();
    setRightPanelEnabled(false);
  }, [backFromPreview, setRightPanelEnabled]);

  if (!item) {
    return (
      <div className="preview-panel preview-panel--empty">
        <div className="preview-empty-state">
          <Inbox size={42} strokeWidth={1.4} className="preview-empty-icon" />
          <div className="preview-empty-title">
            {t('preview.noItemSelected', '未选择条目')}
          </div>
          <div className="preview-empty-hint">
            {t('preview.selectHint', '在左侧点击或使用方向键选中条目以查看高保真预览与详情')}
          </div>
          <button
            type="button"
            className="preview-empty-back-btn"
            onClick={handleEmptyBack}
          >
            <ArrowLeft size={13} />
            {t('preview.backToList', '返回列表')}
          </button>
        </div>
      </div>
    );
  }

  // Keying by item.id cleanly resets all per-item transient preview states on selection change.
  return <PreviewPanelContent key={item.id} item={item} />;
}

function PreviewPanelContent({ item }) {
  const { t, i18n } = useTranslation();
  const [isEditingContent, setIsEditingContent] = useState(false);
  const [isSavingContent, setIsSavingContent] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [openFeedback, setOpenFeedback] = useState(null); // 'open' | 'reveal'
  const [lightboxSrc, setLightboxSrc] = useState(null);
  const [previewToast, setPreviewToast] = useState('');
  const [copiedToolbarAction, setCopiedToolbarAction] = useState(null);
  const [showDecodedView, setShowDecodedView] = useState(false);
  const [showMarkdownRaw, setShowMarkdownRaw] = useState(false);
  const [isPreviewExpanded, setIsPreviewExpanded] = useState(false);
  const [showAIAssistant, setShowAIAssistant] = useState(false);
  const [isSendingEmail, setIsSendingEmail] = useState(false);

  const toolbarCopyTimerRef = useRef(null);
  const previewToastTimerRef = useRef(null);
  const deleteConfirmTimerRef = useRef(null);
  const openFeedbackTimerRef = useRef(null);
  const panelRef = useRef(null);
  const contentSelectableRef = useRef(null);
  const previewBodyRef = useRef(null);
  const noteSectionRef = useRef(null);
  const wasNoteEditingRef = useRef(false);
  const isMountedRef = useIsMounted();
  const editHydrateReqSeqRef = useRef(0);

  const backFromPreview = useAppStore((s) => s.backFromPreview);
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const generateAITags = useAppStore((s) => s.generateAITags);
  const handleOCR = useAppStore((s) => s.handleOCR);
  const handleOpenItem = useAppStore((s) => s.handleOpenItem);
  const handleOpenUrl = useAppStore((s) => s.handleOpenUrl);
  const handleRevealInFolder = useAppStore((s) => s.handleRevealInFolder);
  const handleSaveImageAs = useAppStore((s) => s.handleSaveImageAs);
  const handleCopy = useAppStore((s) => s.handleCopy);
  const handleCopyAndAutoPaste = useAppStore((s) => s.handleCopyAndAutoPaste);
  const handleCopyPlainText = useAppStore((s) => s.handleCopyPlainText);
  const autoPasteOnDoubleClick = useAppStore((s) => s.autoPasteOnDoubleClick);
  const updateItemContent = useAppStore((s) => s.updateItemContent);
  const patchPreviewItem = useAppStore((s) => s.patchPreviewItem);
  const deleteItem = useAppStore((s) => s.deleteItem);
  const isCopied = useAppStore((s) => s.copiedItemId === item.id && s.copyFeedbackSource === 'preview');
  const isGeneratingAI = useAppStore((s) => (
    s.generatingAI === item.id || (Array.isArray(s.generatingAiIds) && s.generatingAiIds.includes(item.id))
  ));
  const aiEnabled = useAppStore((s) => s.aiEnabled);
  const isOcrProcessing = useAppStore((s) => (
    s.ocrProcessing === item.id || (Array.isArray(s.ocrProcessingIds) && s.ocrProcessingIds.includes(item.id))
  ));
  const itemsRevision = useAppStore((s) => s.itemsRevision);
  const openShareModal = useAppStore((s) => s.openShareModal);
  const historyStreamEnabled = useAppStore((s) => s.historyStreamEnabled);
  const isMiniMode = useAppStore((s) => s.isMiniMode);
  const historyTagShortcutEnabled = useAppStore((s) => s.historyTagShortcutEnabled);
  const selectedItemCount = useAppStore((s) => s.selectedItemIds.length);
  const emailRelayConfig = useAppStore((s) => s.emailRelayConfig);
  const textChunkSplitterEnabled = useAppStore((s) => s.textChunkSplitterEnabled);
  const emailRelayEnabled = useAppStore((s) => s.emailRelayEnabled);

  const editingNoteId = useAppStore((s) => s.editingNoteId);
  const editNote = useAppStore((s) => (s.editingNoteId === item.id ? s.editNote : ''));
  const setEditNote = useAppStore((s) => s.setEditNote);
  const startEditNote = useAppStore((s) => s.startEditNote);
  const saveNote = useAppStore((s) => s.saveNote);
  const cancelNoteEdit = useAppStore((s) => s.cancelNoteEdit);

  const selectedTags = useAppStore((s) => s.selectedTags);
  const showFavoritesOnly = useAppStore((s) => s.showFavoritesOnly);
  const collectionSelectedTags = useAppStore((s) => s.collectionSelectedTags);
  const toggleCollectionTag = useAppStore((s) => s.toggleCollectionTag);
  const addingTagItemId = useAppStore((s) => s.addingTagItemId);
  const newTagInput = useAppStore((s) => (s.addingTagItemId === item.id ? s.newTagInput : ''));
  const setNewTagInput = useAppStore((s) => s.setNewTagInput);
  const startAddTag = useAppStore((s) => s.startAddTag);
  const cancelAddTag = useAppStore((s) => s.cancelAddTag);
  const addTagToItem = useAppStore((s) => s.addTagToItem);
  const handleTagClick = useAppStore((s) => s.handleTagClick);

  const itemContent = item?.content;
  const itemType = item?.type_;
  const itemCodeLanguage = item?.code_language;
  const itemMetadata = item?.metadata;
  const itemOcrText = item?.ocr_text;

  const tags = useMemo(() => getTags(item.tags), [item.tags]);
  const hasAITags = useMemo(() => tags.some((tag) => tag.startsWith('AI:')), [tags]);
  const shouldShowAIButton = Boolean(aiEnabled && itemType === 'text' && itemContent && !hasAITags);
  const shouldShowOCRButton = Boolean(itemType === 'image' && !itemOcrText);

  const textOpenableUrls = useMemo(() => (
    itemType === 'text' ? extractOpenableUrls(itemContent) : []
  ), [itemType, itemContent]);
  const textOpenablePaths = useMemo(() => (
    itemType === 'text' ? extractOpenableFilePaths(itemContent) : []
  ), [itemType, itemContent]);
  const shouldShowOpenButton = itemType === 'link' || itemType === 'file' || textOpenablePaths.length > 0 || textOpenableUrls.length > 0;
  const shouldShowRevealButton = itemType === 'file' || (itemType === 'image' && !!item.image_paths) || textOpenablePaths.length > 0;
  const shouldShowSaveImageButton = itemType === 'image' && !!item.image_paths;
  const assistantSourceText = useMemo(() => (
    itemType === 'image' ? (itemOcrText || '') : (itemContent || '')
  ), [itemContent, itemOcrText, itemType]);
  const canUseAIAssistant = assistantSourceText.trim().length > 0;

  const pureColorPreview = useMemo(() => (
    itemType === 'text' ? parsePureColorText(itemContent) : null
  ), [itemType, itemContent]);
  const timestampCandidate = useMemo(() => (
    itemType === 'text' ? detectTimestampCandidate(itemContent) : null
  ), [itemType, itemContent]);
  const isCurlCandidate = useMemo(() => (
    Boolean(itemType === 'text' && itemContent && isCurlCommand(itemContent))
  ), [itemType, itemContent]);
  const isDateTime = useMemo(() => (
    Boolean(itemType === 'text' && itemContent && isDateTimeCandidate(itemContent))
  ), [itemType, itemContent]);
  const convertedTimestampText = useMemo(() => (
    timestampCandidate ? formatTimestampCandidate(timestampCandidate, i18n.language) : ''
  ), [timestampCandidate, i18n.language]);

  const activeTransforms = useMemo(() => {
    if (!itemContent || (itemType !== 'text' && itemType !== 'code' && itemType !== 'link' && !itemCodeLanguage)) {
      return [];
    }
    return resolveMatchingTransforms(itemContent, { language: i18n.language, code_language: itemCodeLanguage });
  }, [itemContent, itemType, itemCodeLanguage, i18n.language]);

  const previewableRule = useMemo(() => (
    activeTransforms.find((r) => r.previewable) || null
  ), [activeTransforms]);

  const contentToDisplay = useMemo(() => {
    if (showDecodedView && previewableRule) {
      return previewableRule.apply(itemContent, { language: i18n.language, code_language: itemCodeLanguage });
    }
    return itemContent || '';
  }, [showDecodedView, previewableRule, itemContent, i18n.language, itemCodeLanguage]);

  const openButtonTitle = (itemType === 'file' || textOpenablePaths.length > 0) ? t('item.openFile') : t('item.openLink');
  const previewTypeClass = itemCodeLanguage ? 'type-code' : `type-${itemType || 'text'}`;
  const aiRetrieval = useMemo(() => getAiRetrievalFromMetadata(itemMetadata), [itemMetadata]);
  const itemTypeLabel = useMemo(() => {
    if (isCurlCandidate) return t('curl.badge', 'cURL');
    if (isDateTime) return t('search.typeFilter.time', '时间');
    const typeKey = itemCodeLanguage
      ? 'code'
      : (['text', 'image', 'file', 'link'].includes(itemType) ? itemType : 'all');
    return t(`search.typeFilter.${typeKey}`);
  }, [isCurlCandidate, isDateTime, itemCodeLanguage, itemType, t]);

  const selectPreviewContent = useCallback(() => {
    const contentEl = contentSelectableRef.current;
    const selection = window.getSelection();
    if (!contentEl || !selection) return false;

    const range = document.createRange();
    range.selectNodeContents(contentEl);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }, []);

  useEffect(() => {
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0) {
      selection.removeAllRanges();
    }
    return () => {
      if (toolbarCopyTimerRef.current) clearTimeout(toolbarCopyTimerRef.current);
      if (previewToastTimerRef.current) clearTimeout(previewToastTimerRef.current);
      if (deleteConfirmTimerRef.current) clearTimeout(deleteConfirmTimerRef.current);
      if (openFeedbackTimerRef.current) clearTimeout(openFeedbackTimerRef.current);
    };
  }, []);

  const showPreviewToast = useCallback((message, duration = 2000) => {
    if (!message || !isMountedRef.current) return;
    setPreviewToast(message);
    if (previewToastTimerRef.current) {
      clearTimeout(previewToastTimerRef.current);
    }
    previewToastTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) {
        setPreviewToast('');
      }
      previewToastTimerRef.current = null;
    }, duration);
  }, [isMountedRef]);

  const getCopyFailureMessage = useCallback(() => {
    const reason = useAppStore.getState().lastCopyFailureReason;
    return reason === 'skipped-internal'
      ? t('item.copySkippedQollectSource')
      : t('item.copyFailed');
  }, [t]);

  const handleStartEditContent = useCallback(async () => {
    const targetId = item?.id;
    if (!targetId) return;
    const reqSeq = ++editHydrateReqSeqRef.current;
    setShowAIAssistant(false);
    cancelNoteEdit();
    let targetItem = item;
    if (targetItem?.content_truncated) {
      try {
        const hydrated = await hydrateItemIfNeeded(targetItem);
        if (!isMountedRef.current || reqSeq !== editHydrateReqSeqRef.current) {
          return;
        }
        if (hydrated?.id === targetItem.id) {
          targetItem = hydrated;
          patchPreviewItem(hydrated);
        }
      } catch (error) {
        console.error('加载完整内容失败:', error);
      }
      if (!isMountedRef.current || reqSeq !== editHydrateReqSeqRef.current) {
        return;
      }
      if (targetItem?.content_truncated) {
        showPreviewToast(t('editModal.truncatedReadOnlyHint'));
        return;
      }
    }
    if (!isMountedRef.current || reqSeq !== editHydrateReqSeqRef.current) {
      return;
    }
    setEditContent(targetItem?.content || '');
    setIsEditingContent(true);
  }, [cancelNoteEdit, isMountedRef, item, patchPreviewItem, showPreviewToast, t]);

  const handleContentKeyDown = useCallback((e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      if (selectPreviewContent()) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
  }, [selectPreviewContent]);

  const handleContentDoubleClick = useCallback(async () => {
    if (item.type_ === 'file') {
      await handleOpenItem(item);
      return;
    }
    if (item.type_ === 'image') {
      const copied = autoPasteOnDoubleClick
        ? await handleCopyAndAutoPaste(item, 'preview', { bypassInternalSourceProtection: true })
        : await handleCopy(item, 'preview');
      if (!copied && isMountedRef.current) {
        showPreviewToast(getCopyFailureMessage());
      }
      return;
    }
    if (contentToDisplay) {
      const isUnmodifiedItemText = contentToDisplay === (item.content || '');
      const ok = autoPasteOnDoubleClick && isUnmodifiedItemText
        ? await handleCopyAndAutoPaste(item, 'preview', { bypassInternalSourceProtection: true })
        : await handleCopyPlainText(contentToDisplay, 'preview', { autoPaste: autoPasteOnDoubleClick });
      if (ok === false && isMountedRef.current) {
        showPreviewToast(getCopyFailureMessage());
      }
    }
  }, [
    autoPasteOnDoubleClick,
    contentToDisplay,
    getCopyFailureMessage,
    handleCopy,
    handleCopyAndAutoPaste,
    handleCopyPlainText,
    handleOpenItem,
    isMountedRef,
    item,
    showPreviewToast,
  ]);

  const handleDeleteClick = useCallback(() => {
    if (showDeleteConfirm) {
      if (deleteConfirmTimerRef.current) {
        clearTimeout(deleteConfirmTimerRef.current);
        deleteConfirmTimerRef.current = null;
      }
      setShowDeleteConfirm(false);
      deleteItem(item);
      return;
    }
    setShowDeleteConfirm(true);
    showPreviewToast(t('item.confirmDelete'));
    if (deleteConfirmTimerRef.current) {
      clearTimeout(deleteConfirmTimerRef.current);
    }
    deleteConfirmTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) {
        setShowDeleteConfirm(false);
      }
      deleteConfirmTimerRef.current = null;
    }, 3000);
  }, [deleteItem, isMountedRef, item, showDeleteConfirm, showPreviewToast, t]);

  const emailFromAddress = emailRelayConfig?.from_address || '';
  const handleQuickSendEmail = useCallback(async (e) => {
    e?.stopPropagation();
    if (!item || isSendingEmail) return;
    if (!emailFromAddress) {
      showPreviewToast(t('item.emailNotConfigured'));
      return;
    }
    setIsSendingEmail(true);
    try {
      const recipients = await sendClipboardItemViaEmail({
        itemId: item.id,
        recipients: [],
      });
      if (!isMountedRef.current) return;
      showPreviewToast(t('item.sentToEmailToast', { email: recipients || emailFromAddress }));
    } catch (err) {
      console.error('Send clipboard item via email failed:', err);
      if (!isMountedRef.current) return;
      showPreviewToast(t('item.sendEmailFailed', { error: String(err) }));
    } finally {
      if (isMountedRef.current) {
        setIsSendingEmail(false);
      }
    }
  }, [emailFromAddress, isMountedRef, isSendingEmail, item, showPreviewToast, t]);

  const handleTriggerOCR = useCallback(async () => {
    if (!item || item.type_ !== 'image' || isOcrProcessing) return;
    try {
      const text = await handleOCR(item);
      if (!isMountedRef.current) return;
      if (text && text.trim()) {
        showPreviewToast(t('item.recognizedText'));
      } else {
        showPreviewToast(t('item.noTextRecognized', { defaultValue: '未识别到有效文字' }));
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      const rawMsg = String(err?.message || err || '');
      const isNotConfigured = rawMsg.includes('not initialized') || rawMsg.includes('未初始化');
      showPreviewToast(
        isNotConfigured
          ? t('settings.ocr.notConfigured')
          : t('item.ocrFailed', { error: rawMsg }),
      );
    }
  }, [handleOCR, isMountedRef, isOcrProcessing, item, showPreviewToast, t]);

  const handlePreviewCopy = useCallback(async () => {
    const copied = autoPasteOnDoubleClick
      ? await handleCopyAndAutoPaste(item, 'preview', { bypassInternalSourceProtection: true })
      : await handleCopy(item, 'preview');
    if (!copied && isMountedRef.current) {
      showPreviewToast(getCopyFailureMessage());
    }
  }, [
    autoPasteOnDoubleClick,
    getCopyFailureMessage,
    handleCopy,
    handleCopyAndAutoPaste,
    isMountedRef,
    item,
    showPreviewToast,
  ]);

  const itemId = item?.id;
  const itemContentTruncated = Boolean(item?.content_truncated);
  const handleSaveContent = useCallback(async () => {
    if (isSavingContent) return;
    if (!itemId) return;
    if (itemContentTruncated) {
      showPreviewToast(t('editModal.truncatedReadOnlyHint'));
      setIsEditingContent(false);
      return;
    }
    setIsSavingContent(true);
    try {
      await updateItemContent(itemId, editContent);
      if (isMountedRef.current) {
        setIsEditingContent(false);
      }
    } catch (error) {
      console.error('保存内容失败:', error);
      if (isMountedRef.current) {
        showPreviewToast(t('error.saveFailed', { error: String(error?.message || error || t('item.unknown')) }));
      }
    } finally {
      if (isMountedRef.current) {
        setIsSavingContent(false);
      }
    }
  }, [editContent, isMountedRef, isSavingContent, itemContentTruncated, itemId, showPreviewToast, t, updateItemContent]);

  const rawBackendUserTags = useBackendUserTags({
    enabled: addingTagItemId === item.id,
    query: newTagInput.trim(),
    refreshKey: itemsRevision,
    limit: 120,
    debounceMs: 180,
  });

  const filteredUserTags = useMemo(() => {
    const seen = new Set();
    const cleaned = [];
    rawBackendUserTags.forEach((tag) => {
      if (typeof tag !== 'string') return;
      const normalized = tag.trim();
      if (!normalized || hasReservedTagPrefix(normalized) || seen.has(normalized)) return;
      seen.add(normalized);
      cleaned.push(normalized);
    });

    const query = newTagInput.trim().toLowerCase();
    if (!query) return cleaned;

    const prefixMatches = [];
    const partialMatches = [];
    cleaned.forEach((tag) => {
      const lowered = tag.toLowerCase();
      if (!lowered.includes(query)) return;
      if (lowered.startsWith(query)) {
        prefixMatches.push(tag);
      } else {
        partialMatches.push(tag);
      }
    });
    return [...prefixMatches, ...partialMatches];
  }, [rawBackendUserTags, newTagInput]);

  const handleTagInputKeyDown = useCallback((itemObj, e) => {
    if (e.isComposing || e.nativeEvent?.isComposing) return;
    if (e.key === 'Enter' && newTagInput.trim()) {
      addTagToItem(itemObj, newTagInput.trim());
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelAddTag();
    }
  }, [addTagToItem, cancelAddTag, newTagInput]);

  // Collection tag rail only filters user tags; ignore reserved AI/Source/Type tags when in collection mode.
  const handlePreviewTagClick = useCallback((tag, event) => {
    if (showFavoritesOnly) {
      if (hasReservedTagPrefix(tag) || parseSystemTag(tag).kind !== 'user') {
        return;
      }
      toggleCollectionTag(tag);
      return;
    }
    handleTagClick(tag, event);
  }, [handleTagClick, showFavoritesOnly, toggleCollectionTag]);

  const isNoteEditing = editingNoteId === item.id;

  usePreviewKeyboardShortcuts({
    panelRef,
    item,
    historyStreamEnabled,
    historyTagShortcutEnabled,
    isEditingContent,
    isNoteEditing,
    addingTagItemId,
    selectedItemCount,
    lightboxSrc,
    showAIAssistant,
    setShowAIAssistant,
    selectPreviewContent,
    startAddTag,
    startEditNote,
    backFromPreview,
  });

  const handleOpen = useCallback(() => {
    if (openFeedback === 'open') return;
    setOpenFeedback('open');
    if (openFeedbackTimerRef.current) clearTimeout(openFeedbackTimerRef.current);
    openFeedbackTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setOpenFeedback(null);
      openFeedbackTimerRef.current = null;
    }, 1500);
    if (item.type_ === 'link' || item.type_ === 'file') {
      handleOpenItem(item);
      return;
    }
    if (textOpenablePaths.length > 0) {
      invoke('open_file_path', { path: textOpenablePaths[0] }).catch((error) => {
        console.error('open file path failed:', error);
      });
      return;
    }
    if (textOpenableUrls.length > 0) {
      handleOpenUrl(textOpenableUrls[0]);
    }
  }, [handleOpenItem, handleOpenUrl, isMountedRef, item, textOpenablePaths, textOpenableUrls, openFeedback]);

  const handleReveal = useCallback(() => {
    if (openFeedback === 'reveal') return;
    setOpenFeedback('reveal');
    if (openFeedbackTimerRef.current) clearTimeout(openFeedbackTimerRef.current);
    openFeedbackTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setOpenFeedback(null);
      openFeedbackTimerRef.current = null;
    }, 1500);
    if (item.type_ === 'file' || item.type_ === 'image') {
      handleRevealInFolder(item);
      return;
    }
    if (textOpenablePaths.length > 0) {
      invoke('reveal_file_path', { path: textOpenablePaths[0] }).catch((error) => {
        console.error('reveal file path failed:', error);
      });
    }
  }, [handleRevealInFolder, isMountedRef, item, textOpenablePaths, openFeedback]);

  const setToolbarCopiedFeedback = useCallback((actionKey) => {
    if (!isMountedRef.current) return;
    setCopiedToolbarAction(actionKey);
    if (toolbarCopyTimerRef.current) clearTimeout(toolbarCopyTimerRef.current);
    toolbarCopyTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) {
        setCopiedToolbarAction((current) => (current === actionKey ? null : current));
      }
      toolbarCopyTimerRef.current = null;
    }, 1100);
  }, [isMountedRef]);

  const runToolbarCopyAction = useCallback(async (actionKey, copyAction) => {
    const ok = await copyAction();
    if (!isMountedRef.current) return;
    if (ok !== false) {
      setToolbarCopiedFeedback(actionKey);
    } else {
      showPreviewToast(getCopyFailureMessage());
    }
  }, [getCopyFailureMessage, isMountedRef, setToolbarCopiedFeedback, showPreviewToast]);

  const handleCancelEditContent = useCallback(() => {
    setIsEditingContent(false);
  }, []);

  const handleToggleAIAssistant = useCallback(() => {
    setShowAIAssistant((prev) => {
      if (!prev) setIsEditingContent(false);
      return !prev;
    });
  }, []);

  const handleToggleNoteEdit = useCallback(() => {
    if (isNoteEditing) {
      cancelNoteEdit();
    } else {
      if (showAIAssistant) setShowAIAssistant(false);
      startEditNote(item);
    }
  }, [cancelNoteEdit, isNoteEditing, item, showAIAssistant, startEditNote]);

  const handleCloseAIAssistant = useCallback(() => {
    setShowAIAssistant(false);
  }, []);

  useEffect(() => {
    if (isNoteEditing) {
      wasNoteEditingRef.current = true;
      const timer = setTimeout(() => {
        if (noteSectionRef.current && previewBodyRef.current) {
          previewBodyRef.current.scrollTo({
            top: noteSectionRef.current.offsetTop,
            behavior: 'smooth',
          });
        }
      }, 50);
      return () => clearTimeout(timer);
    }
    if (wasNoteEditingRef.current) {
      wasNoteEditingRef.current = false;
      previewBodyRef.current?.scrollTo({
        top: 0,
        behavior: 'smooth',
      });
    }
    return undefined;
  }, [isNoteEditing]);

  return (
    <div className={`preview-panel ${previewTypeClass} ${showAIAssistant ? 'ai-workspace-active' : ''}`} ref={panelRef}>
      {lightboxSrc && <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />}
      {previewToast && (
        <div className="preview-action-toast" role="status" aria-live="polite">
          {previewToast}
        </div>
      )}
      {showAIAssistant ? (
        <Suspense fallback={null}>
          <AIAssistantWorkspace
            item={item}
            sourceText={assistantSourceText}
            sourceType={item.type_}
            onClose={handleCloseAIAssistant}
            onFeedback={showPreviewToast}
          />
        </Suspense>
      ) : (
        <>
          <PreviewHeaderNav
            t={t}
            language={i18n.language}
            item={item}
            itemTypeLabel={itemTypeLabel}
            isCopied={isCopied}
            shouldShowSaveImageButton={shouldShowSaveImageButton}
            showDeleteConfirm={showDeleteConfirm}
            editingNoteId={editingNoteId}
            cancelNoteEdit={cancelNoteEdit}
            backFromPreview={backFromPreview}
            autoPasteOnDoubleClick={autoPasteOnDoubleClick}
            onCopy={handlePreviewCopy}
            onToggleFavorite={toggleFavorite}
            onOpenLightbox={setLightboxSrc}
            onDeleteClick={handleDeleteClick}
            selectedTags={showFavoritesOnly ? collectionSelectedTags : selectedTags}
            onTagClick={handlePreviewTagClick}
            addingTagItemId={addingTagItemId}
            newTagInput={newTagInput}
            onNewTagInputChange={setNewTagInput}
            onTagInputKeyDown={handleTagInputKeyDown}
            onStartAddTag={startAddTag}
            onCancelAddTag={cancelAddTag}
            onAddTagToItem={addTagToItem}
            filteredUserTags={filteredUserTags}
          />

          <PreviewContentBody
            t={t}
            language={i18n.language}
            item={item}
            isMiniMode={isMiniMode}
            previewBodyRef={previewBodyRef}
            noteSectionRef={noteSectionRef}
            contentSelectableRef={contentSelectableRef}
            isCopied={isCopied}
            pureColorPreview={pureColorPreview}
            convertedTimestampText={convertedTimestampText}
            aiRetrieval={aiRetrieval}
            isCurlCandidate={isCurlCandidate}
            isEditingContent={isEditingContent}
            setIsEditingContent={setIsEditingContent}
            editContent={editContent}
            setEditContent={setEditContent}
            onSaveContent={handleSaveContent}
            contentToDisplay={contentToDisplay}
            isPreviewExpanded={isPreviewExpanded}
            setIsPreviewExpanded={setIsPreviewExpanded}
            showMarkdownRaw={showMarkdownRaw}
            setShowMarkdownRaw={setShowMarkdownRaw}
            previewableRule={previewableRule}
            showDecodedView={showDecodedView}
            setShowDecodedView={setShowDecodedView}
            textChunkSplitterEnabled={textChunkSplitterEnabled}
            onCopyPlainText={handleCopyPlainText}
            showPreviewToast={showPreviewToast}
            getCopyFailureMessage={getCopyFailureMessage}
            onContentDoubleClick={handleContentDoubleClick}
            onContentKeyDown={handleContentKeyDown}
            onOpenLightbox={setLightboxSrc}
            isNoteEditing={isNoteEditing}
            editingNoteId={editingNoteId}
            editNote={editNote}
            setEditNote={setEditNote}
            startEditNote={startEditNote}
            saveNote={saveNote}
            cancelNoteEdit={cancelNoteEdit}
          />

          <PreviewToolbar
            t={t}
            language={i18n.language}
            item={item}
            isEditingContent={isEditingContent}
            isSavingContent={isSavingContent}
            onCancelEditContent={handleCancelEditContent}
            onSaveContent={handleSaveContent}
            copiedToolbarAction={copiedToolbarAction}
            runToolbarCopyAction={runToolbarCopyAction}
            onCopyPlainText={handleCopyPlainText}
            activeTransforms={activeTransforms}
            pureColorPreview={pureColorPreview}
            shouldShowAIButton={shouldShowAIButton}
            isGeneratingAI={isGeneratingAI}
            onGenerateAITags={generateAITags}
            showPreviewToast={showPreviewToast}
            showAIAssistant={showAIAssistant}
            canUseAIAssistant={canUseAIAssistant}
            onToggleAIAssistant={handleToggleAIAssistant}
            shouldShowOpenButton={shouldShowOpenButton}
            openButtonTitle={openButtonTitle}
            openFeedback={openFeedback}
            onOpen={handleOpen}
            shouldShowRevealButton={shouldShowRevealButton}
            onReveal={handleReveal}
            shouldShowSaveImageButton={shouldShowSaveImageButton}
            onSaveImageAs={handleSaveImageAs}
            emailRelayEnabled={emailRelayEnabled}
            emailRelayConfig={emailRelayConfig}
            isSendingEmail={isSendingEmail}
            onQuickSendEmail={handleQuickSendEmail}
            onStartEditContent={handleStartEditContent}
            isNoteEditing={isNoteEditing}
            onToggleNoteEdit={handleToggleNoteEdit}
            onOpenShareModal={openShareModal}
            shouldShowOCRButton={shouldShowOCRButton}
            isOcrProcessing={isOcrProcessing}
            onTriggerOCR={handleTriggerOCR}
          />
        </>
      )}
    </div>
  );
}

export default PreviewPanel;
