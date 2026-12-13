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
import { hasActiveModalOverlay, isEditableElement } from '../../utils/domHelpers';
import { getTags } from '../../utils/tagHelpers';
import { getUserTags as getUserTagsSvc } from '../../services/clipboardService';
import { getAiRetrievalFromMetadata } from '../../utils/filenameNaming';
import ImageLightbox from '../ImageLightbox/ImageLightbox';
import { isCurlCommand } from '../../utils/curlParser';
import { resolveMatchingTransforms } from '../../utils/transforms/index.js';
import { sendClipboardItemViaEmail } from '../../services/emailRelayService';
import PreviewHeaderNav from './PreviewHeaderNav';
import PreviewContentBody from './PreviewContentBody';
import PreviewToolbar from './PreviewToolbar';

const AIAssistantWorkspace = lazy(() => import('../../features/ai-assistant/components/AIAssistantWorkspace'));

function PreviewPanel() {
  const { t } = useTranslation();
  const previewItem = useAppStore((s) => s.previewItem);
  const backFromPreview = useAppStore((s) => s.backFromPreview);
  const setRightPanelEnabled = useAppStore((s) => s.setRightPanelEnabled);
  const previewItemId = previewItem?.id ?? null;
  const livePreviewItem = useAppStore(useCallback(
    (state) => {
      if (!previewItemId) return null;
      return state.itemsById?.get(previewItemId) || null;
    },
    [previewItemId],
  ));

  const handleEmptyBack = useCallback(() => {
    backFromPreview();
    setRightPanelEnabled(false);
  }, [backFromPreview, setRightPanelEnabled]);

  // Prefer hydrated preview payload while still inheriting fast-changing flags from list state.
  const item = useMemo(() => {
    if (!previewItemId) return null;
    const latest = livePreviewItem;
    if (!latest) return previewItem;

    const latestUpdatedAt = Number(latest.updated_at || 0);
    const previewUpdatedAt = Number(previewItem?.updated_at || 0);
    const latestIsNewer = latestUpdatedAt > previewUpdatedAt;
    const latestHasFullContent = !latest.content_truncated && latest.content != null;
    const latestHasFullOcr = !latest.ocr_truncated && latest.ocr_text != null;

    const hasHydratedContent = Boolean(
      previewItem
      && !previewItem.content_truncated
      && previewItem.content != null
      && !(latestIsNewer && latestHasFullContent)
    );
    const hasHydratedOcr = Boolean(
      previewItem
      && !previewItem.ocr_truncated
      && previewItem.ocr_text != null
      && !(latestIsNewer && latestHasFullOcr)
    );

    return {
      ...latest,
      content: hasHydratedContent ? previewItem.content : (latest.content ?? previewItem?.content),
      original_content: (latestIsNewer && latest.original_content != null)
        ? latest.original_content
        : (previewItem?.original_content ?? latest.original_content),
      ocr_text: hasHydratedOcr ? previewItem.ocr_text : (latest.ocr_text ?? previewItem?.ocr_text),
      content_truncated: hasHydratedContent
        ? false
        : (latestHasFullContent ? false : Boolean(previewItem?.content_truncated ?? latest.content_truncated)),
      ocr_truncated: hasHydratedOcr
        ? false
        : (latestHasFullOcr ? false : Boolean(previewItem?.ocr_truncated ?? latest.ocr_truncated)),
    };
  }, [livePreviewItem, previewItem, previewItemId]);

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
  const [debouncedTagSuggestionQuery, setDebouncedTagSuggestionQuery] = useState('');
  const [backendUserTags, setBackendUserTags] = useState([]);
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
  const isMountedRef = useRef(true);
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
  const handleCopyPlainText = useAppStore((s) => s.handleCopyPlainText);
  const updateItemContent = useAppStore((s) => s.updateItemContent);
  const patchPreviewItem = useAppStore((s) => s.patchPreviewItem);
  const patchItemInStore = useAppStore((s) => s.patchItemInStore);
  const deleteItem = useAppStore((s) => s.deleteItem);
  const copiedItemId = useAppStore((s) => s.copiedItemId);
  const copyFeedbackSource = useAppStore((s) => s.copyFeedbackSource);
  const generatingAI = useAppStore((s) => s.generatingAI);
  const aiEnabled = useAppStore((s) => s.aiEnabled);
  const ocrProcessing = useAppStore((s) => s.ocrProcessing);
  const itemsRevision = useAppStore((s) => s.itemsRevision);
  const openShareModal = useAppStore((s) => s.openShareModal);
  const historyTagShortcutEnabled = useAppStore((s) => s.historyTagShortcutEnabled);
  const selectedItemIds = useAppStore((s) => s.selectedItemIds);
  const emailRelayConfig = useAppStore((s) => s.emailRelayConfig);
  const textChunkSplitterEnabled = useAppStore((s) => s.textChunkSplitterEnabled);
  const emailRelayEnabled = useAppStore((s) => s.emailRelayEnabled);

  const editingNoteId = useAppStore((s) => s.editingNoteId);
  const editNote = useAppStore((s) => s.editNote);
  const setEditNote = useAppStore((s) => s.setEditNote);
  const startEditNote = useAppStore((s) => s.startEditNote);
  const saveNote = useAppStore((s) => s.saveNote);
  const cancelNoteEdit = useAppStore((s) => s.cancelNoteEdit);

  const selectedTags = useAppStore((s) => s.selectedTags);
  const showFavoritesOnly = useAppStore((s) => s.showFavoritesOnly);
  const collectionSelectedTags = useAppStore((s) => s.collectionSelectedTags);
  const toggleCollectionTag = useAppStore((s) => s.toggleCollectionTag);
  const addingTagItemId = useAppStore((s) => s.addingTagItemId);
  const newTagInput = useAppStore((s) => s.newTagInput);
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

  const isCopied = copiedItemId === item.id && copyFeedbackSource === 'preview';
  const tags = getTags(item.tags);
  const hasAITags = tags.some((tag) => tag.startsWith('AI:'));
  const shouldShowAIButton = aiEnabled && itemType === 'text' && itemContent && !hasAITags;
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
      return previewableRule.apply(itemContent, { language: i18n.language });
    }
    return itemContent || '';
  }, [showDecodedView, previewableRule, itemContent, i18n.language]);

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
    isMountedRef.current = true;
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0) {
      selection.removeAllRanges();
    }
    return () => {
      isMountedRef.current = false;
      if (toolbarCopyTimerRef.current) clearTimeout(toolbarCopyTimerRef.current);
      if (previewToastTimerRef.current) clearTimeout(previewToastTimerRef.current);
      if (deleteConfirmTimerRef.current) clearTimeout(deleteConfirmTimerRef.current);
      if (openFeedbackTimerRef.current) clearTimeout(openFeedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const handleGlobalSelectAll = (e) => {
      if (isEditingContent) return;
      if (e.isComposing || e.nativeEvent?.isComposing) return;
      if (hasActiveModalOverlay()) return;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'a') return;
      if (isEditableElement(e.target)) return;

      const panelEl = panelRef.current;
      if (!panelEl || panelEl.offsetParent === null) return;

      const target = e.target;
      const activeElement = document.activeElement;
      const targetInsidePanel = target instanceof Node && panelEl.contains(target);
      const activeInsidePanel = activeElement instanceof Node && panelEl.contains(activeElement);
      const bodyTarget = target === document.body || target === document.documentElement;
      if (!targetInsidePanel && !activeInsidePanel && !bodyTarget) return;

      if (selectPreviewContent()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener('keydown', handleGlobalSelectAll, true);
    return () => {
      window.removeEventListener('keydown', handleGlobalSelectAll, true);
    };
  }, [isEditingContent, selectPreviewContent]);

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
  }, []);

  const handleStartEditContent = async () => {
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
  };

  const handleContentKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      if (selectPreviewContent()) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
  };

  const handleContentDoubleClick = async () => {
    if (item.type_ === 'file') {
      await handleOpenItem(item);
      return;
    }
    if (contentToDisplay) {
      await handleCopyPlainText(contentToDisplay, 'preview');
    } else if (item.type_ === 'image') {
      const copied = await handleCopy(item, 'preview');
      if (!copied) {
        showPreviewToast(t('workbench.copySkippedQollectSource'));
      }
    }
  };

  const handleDeleteClick = () => {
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
      setShowDeleteConfirm(false);
      deleteConfirmTimerRef.current = null;
    }, 3000);
  };

  const handleQuickSendEmail = async (e) => {
    e?.stopPropagation();
    if (!item || isSendingEmail) return;
    if (!emailRelayConfig?.from_address) {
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
      showPreviewToast(t('item.sentToEmailToast', { email: recipients || emailRelayConfig.from_address }));
    } catch (err) {
      console.error('Send clipboard item via email failed:', err);
      if (!isMountedRef.current) return;
      showPreviewToast(t('item.sendEmailFailed', { error: String(err) }));
    } finally {
      if (isMountedRef.current) {
        setIsSendingEmail(false);
      }
    }
  };

  const handleTriggerOCR = useCallback(async () => {
    if (!item || item.type_ !== 'image' || ocrProcessing === item.id) return;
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
          : t('item.ocrFailed', { error: rawMsg })
      );
    }
  }, [handleOCR, item, ocrProcessing, showPreviewToast, t]);

  const handlePreviewCopy = useCallback(async () => {
    const copied = await handleCopy(item, 'preview');
    if (!copied && isMountedRef.current) {
      showPreviewToast(t('workbench.copySkippedQollectSource'));
    }
  }, [handleCopy, item, showPreviewToast, t]);

  const handleSaveContent = async () => {
    if (isSavingContent) return;
    const targetId = item?.id;
    if (!targetId) return;
    if (item?.content_truncated) {
      showPreviewToast(t('editModal.truncatedReadOnlyHint'));
      setIsEditingContent(false);
      return;
    }
    setIsSavingContent(true);
    try {
      await updateItemContent(targetId, editContent);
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
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedTagSuggestionQuery(newTagInput.trim());
    }, 180);
    return () => clearTimeout(timer);
  }, [newTagInput]);

  useEffect(() => {
    if (addingTagItemId !== item.id) {
      return undefined;
    }
    let cancelled = false;
    getUserTagsSvc(debouncedTagSuggestionQuery, 120)
      .then((userTags) => {
        if (cancelled) return;
        if (!Array.isArray(userTags)) {
          setBackendUserTags([]);
          return;
        }
        const seenTags = new Set();
        const normalized = [];
        userTags.forEach((tag) => {
          if (typeof tag !== 'string') return;
          const normalizedTag = tag.trim();
          if (!normalizedTag || normalizedTag.startsWith('AI:') || seenTags.has(normalizedTag)) return;
          seenTags.add(normalizedTag);
          normalized.push(normalizedTag);
        });
        setBackendUserTags(normalized);
      })
      .catch((error) => {
        console.error('[PreviewPanel] load user tags failed:', error);
        if (!cancelled) setBackendUserTags([]);
      });
    return () => {
      cancelled = true;
    };
  }, [addingTagItemId, item.id, debouncedTagSuggestionQuery, itemsRevision]);

  const filteredUserTags = useMemo(() => {
    const query = newTagInput.trim().toLowerCase();
    if (!query) return backendUserTags;

    const prefixMatches = [];
    const partialMatches = [];
    backendUserTags.forEach((tag) => {
      const normalizedTag = tag.toLowerCase();
      if (!normalizedTag.includes(query)) return;
      if (normalizedTag.startsWith(query)) {
        prefixMatches.push(tag);
      } else {
        partialMatches.push(tag);
      }
    });
    return [...prefixMatches, ...partialMatches];
  }, [backendUserTags, newTagInput]);

  const handleTagInputKeyDown = (itemObj, e) => {
    if (e.isComposing || e.nativeEvent?.isComposing) return;
    if (e.key === 'Enter' && newTagInput.trim()) {
      addTagToItem(itemObj, newTagInput.trim());
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelAddTag();
    }
  };

  useEffect(() => {
    const isWithinPanelScope = (e) => {
      const panelEl = panelRef.current;
      if (!panelEl || panelEl.offsetParent === null) return false;
      const target = e.target;
      const activeElement = document.activeElement;
      const targetInsidePanel = target instanceof Node && panelEl.contains(target);
      const activeInsidePanel = activeElement instanceof Node && panelEl.contains(activeElement);
      const bodyTarget = target === document.body || target === document.documentElement;
      return targetInsidePanel || activeInsidePanel || bodyTarget;
    };

    const handleQuickTagShortcut = (e) => {
      if (!historyTagShortcutEnabled || isEditingContent) return;
      if (e.isComposing || e.nativeEvent?.isComposing) return;
      if (hasActiveModalOverlay()) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 't') return;
      if (isEditableElement(e.target)) return;
      if (selectedItemIds.length > 0) return;
      if (!isWithinPanelScope(e)) return;

      e.preventDefault();
      e.stopPropagation();

      if (addingTagItemId !== item.id) {
        startAddTag(item);
        return;
      }

      const inputEl = panelRef.current?.querySelector('.preview-tags-section .add-tag-input');
      if (inputEl instanceof HTMLInputElement) {
        inputEl.focus();
        inputEl.select();
      }
    };

    const handleQuickNoteShortcut = (e) => {
      if (e.key !== 'F2') return;
      if (e.isComposing || e.nativeEvent?.isComposing) return;
      if (hasActiveModalOverlay()) return;
      if (isEditingContent) return;
      if (isEditableElement(e.target)) return;
      if (!item?.id) return;
      if (!isWithinPanelScope(e)) return;

      e.preventDefault();
      e.stopPropagation();

      if (showAIAssistant) setShowAIAssistant(false);
      startEditNote(item);
    };

    window.addEventListener('keydown', handleQuickTagShortcut, true);
    window.addEventListener('keydown', handleQuickNoteShortcut, true);
    return () => {
      window.removeEventListener('keydown', handleQuickTagShortcut, true);
      window.removeEventListener('keydown', handleQuickNoteShortcut, true);
    };
  }, [
    historyTagShortcutEnabled,
    isEditingContent,
    addingTagItemId,
    item,
    startAddTag,
    selectedItemIds.length,
    showAIAssistant,
    startEditNote,
  ]);

  useEffect(() => {
    const handleGlobalEscape = (e) => {
      if (e.defaultPrevented || e.key !== 'Escape') return;
      if (e.isComposing || e.nativeEvent?.isComposing) return;
      if (hasActiveModalOverlay()) return;
      if (lightboxSrc) return;
      if (isEditingContent) return;
      if (editingNoteId === item.id) return;
      if (addingTagItemId === item.id) return;
      if (showAIAssistant) {
        e.preventDefault();
        e.stopPropagation();
        setShowAIAssistant(false);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      backFromPreview();
    };
    window.addEventListener('keydown', handleGlobalEscape);
    return () => window.removeEventListener('keydown', handleGlobalEscape);
  }, [lightboxSrc, isEditingContent, editingNoteId, addingTagItemId, item.id, showAIAssistant, backFromPreview]);

  const handleOpen = useCallback(() => {
    if (openFeedback === 'open') return;
    setOpenFeedback('open');
    if (openFeedbackTimerRef.current) clearTimeout(openFeedbackTimerRef.current);
    openFeedbackTimerRef.current = setTimeout(() => {
      setOpenFeedback(null);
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
  }, [handleOpenItem, handleOpenUrl, item, textOpenablePaths, textOpenableUrls, openFeedback]);

  const handleReveal = useCallback(() => {
    if (openFeedback === 'reveal') return;
    setOpenFeedback('reveal');
    if (openFeedbackTimerRef.current) clearTimeout(openFeedbackTimerRef.current);
    openFeedbackTimerRef.current = setTimeout(() => {
      setOpenFeedback(null);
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
  }, [handleRevealInFolder, item, textOpenablePaths, openFeedback]);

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
  }, []);

  const runToolbarCopyAction = useCallback(async (actionKey, copyAction) => {
    const ok = await copyAction();
    if (ok !== false && isMountedRef.current) {
      setToolbarCopiedFeedback(actionKey);
    }
  }, [setToolbarCopiedFeedback]);

  const isNoteEditing = editingNoteId === item.id;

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
      {showAIAssistant ? (
        <Suspense fallback={null}>
          <AIAssistantWorkspace
            item={item}
            sourceText={assistantSourceText}
            sourceType={item.type_}
            onClose={() => setShowAIAssistant(false)}
            onItemUpdated={(updatedItem) => {
              patchItemInStore(updatedItem);
            }}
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
            onCopy={handlePreviewCopy}
            onToggleFavorite={toggleFavorite}
            onOpenLightbox={setLightboxSrc}
            onDeleteClick={handleDeleteClick}
            selectedTags={showFavoritesOnly ? collectionSelectedTags : selectedTags}
            onTagClick={showFavoritesOnly ? toggleCollectionTag : handleTagClick}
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
            previewBodyRef={previewBodyRef}
            noteSectionRef={noteSectionRef}
            contentSelectableRef={contentSelectableRef}
            isCopied={isCopied}
            previewToast={previewToast}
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
            onCancelEditContent={() => setIsEditingContent(false)}
            onSaveContent={handleSaveContent}
            copiedToolbarAction={copiedToolbarAction}
            runToolbarCopyAction={runToolbarCopyAction}
            onCopyPlainText={handleCopyPlainText}
            activeTransforms={activeTransforms}
            pureColorPreview={pureColorPreview}
            shouldShowAIButton={shouldShowAIButton}
            generatingAI={generatingAI}
            onGenerateAITags={generateAITags}
            showPreviewToast={showPreviewToast}
            showAIAssistant={showAIAssistant}
            canUseAIAssistant={canUseAIAssistant}
            onToggleAIAssistant={() => {
              if (!showAIAssistant) setIsEditingContent(false);
              setShowAIAssistant((prev) => !prev);
            }}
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
            onToggleNoteEdit={() => {
              if (isNoteEditing) {
                cancelNoteEdit();
              } else {
                if (showAIAssistant) setShowAIAssistant(false);
                startEditNote(item);
              }
            }}
            onOpenShareModal={openShareModal}
            shouldShowOCRButton={shouldShowOCRButton}
            ocrProcessing={ocrProcessing}
            onTriggerOCR={handleTriggerOCR}
          />
        </>
      )}
    </div>
  );
}

export default PreviewPanel;
