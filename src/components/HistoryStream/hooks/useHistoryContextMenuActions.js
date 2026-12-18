import { useCallback } from 'react';
import { openItemPreview } from '../../../utils/previewInteractionPolicy';
import { hydrateItemIfNeeded } from '../../../store/modules/itemHydration';
import { sendClipboardItemViaEmail } from '../../../services/emailRelayService';

const normalizeText = (value) => (typeof value === 'string' ? value : '');

export default function useHistoryContextMenuActions({
  t,
  language,
  contextMenuState,
  contextMenuItems,
  selectedItemIds,
  selectionAnchorIndexRef,
  closeContextMenu,
  armDeleteConfirm,
  clearSelection,
  setSelectedItemIds,
  setFocusedIndex,
  setPanelMode,
  deleteSelectedItems,
  copySelectedItemsMerged,
  mergeSelectedItemsToNote,
  handleCopy,
  handleCopyPlainText,
  handleCopyAndAutoPaste,
  toggleFavorite,
  handleOpenQuickTag,
  handleOpenQuickNote,
  openEditModal,
  openCompareModal,
  latestComparableTextItem,
  handleOpenItem,
  handleRevealInFolder,
  openShareModal,
  deleteItem,
  showQuickAddFeedback,
}) {
  const handleMergeCopySelected = useCallback(async () => {
    const result = await copySelectedItemsMerged(contextMenuItems);
    if (result?.ok && result.count > 0) {
      showQuickAddFeedback({
        type: 'success',
        message: t('multiSelect.mergeCopyFeedback', { count: result.count }),
      }, 2000);
    }
  }, [copySelectedItemsMerged, contextMenuItems, showQuickAddFeedback, t]);

  const handleMergeToNote = useCallback(async () => {
    const result = await mergeSelectedItemsToNote(contextMenuItems);
    if (result?.ok && result.count > 0) {
      showQuickAddFeedback({
        type: 'success',
        message: t('multiSelect.mergeToNoteFeedback', { count: result.count }),
      }, 2200);
    }
  }, [mergeSelectedItemsToNote, contextMenuItems, showQuickAddFeedback, t]);

  const handleContextMenuAction = useCallback(async (actionKey) => {
    const currentItem = contextMenuState?.item;
    if (!currentItem) return;
    const contextCopySource = contextMenuState?.scope === 'collection' ? 'collection' : 'history';

    const toPlainText = (item) => {
      if (!item) return '';
      if (item.type_ === 'image') {
        return normalizeText(item.ocr_text || item.content);
      }
      return normalizeText(item.content);
    };

    try {
      if (contextMenuState?.isMulti) {
        switch (actionKey) {
          case 'copyMerged':
            await handleMergeCopySelected();
            closeContextMenu();
            return;
          case 'mergeToNote':
            await handleMergeToNote();
            closeContextMenu();
            return;
          case 'clearSelection':
            clearSelection();
            closeContextMenu();
            return;
          case 'deleteSelected':
            if (!armDeleteConfirm('deleteSelected')) {
              showQuickAddFeedback({
                type: 'warning',
                message: t('item.confirmDelete'),
              }, 1700);
              return;
            }
            await deleteSelectedItems();
            closeContextMenu();
            return;
          default:
            closeContextMenu();
            return;
        }
      }

      if (typeof actionKey === 'string' && actionKey.startsWith('transform:')) {
        const transformId = actionKey.slice('transform:'.length);
        const { getTransformRule } = await import('../../../utils/transforms/index.js');
        const rule = getTransformRule(transformId);
        if (rule && currentItem?.content) {
          const fullItem = await hydrateItemIfNeeded(currentItem);
          const transformed = rule.apply(fullItem.content || currentItem.content, {
            language,
            code_language: fullItem.code_language || currentItem.code_language,
          });
          if (typeof transformed === 'string' && transformed.length > 0) {
            await handleCopyPlainText(transformed, contextCopySource);
            showQuickAddFeedback({
              type: 'success',
              message: t(rule.labelKey),
            }, 1500);
          }
        }
        closeContextMenu();
        return;
      }

      switch (actionKey) {
        case 'copy':
          await handleCopy(currentItem, contextCopySource);
          closeContextMenu();
          return;
        case 'copyPlainText': {
          const fullItem = await hydrateItemIfNeeded(currentItem);
          const plainText = toPlainText(fullItem);
          if (plainText) {
            await handleCopyPlainText(plainText, contextCopySource);
          } else {
            await handleCopy(fullItem, contextCopySource);
          }
          closeContextMenu();
          return;
        }
        case 'quickPaste':
          await handleCopyAndAutoPaste(currentItem, contextCopySource, { bypassInternalSourceProtection: true });
          closeContextMenu();
          return;
        case 'multiSelect': {
          const nextSelected = selectedItemIds.includes(currentItem.id)
            ? selectedItemIds
            : [...selectedItemIds, currentItem.id];
          setSelectedItemIds(nextSelected);
          const contextIndex = contextMenuItems.findIndex((candidate) => candidate.id === currentItem.id);
          if (contextIndex >= 0) {
            setFocusedIndex(contextIndex);
            selectionAnchorIndexRef.current = contextIndex;
          }
          closeContextMenu();
          return;
        }
        case 'favorite':
          await toggleFavorite(currentItem);
          closeContextMenu();
          return;
        case 'tag':
          handleOpenQuickTag(currentItem, { x: contextMenuState.x, y: contextMenuState.y });
          closeContextMenu();
          return;
        case 'editNote':
          handleOpenQuickNote(currentItem, { x: contextMenuState.x, y: contextMenuState.y });
          closeContextMenu();
          return;
        case 'editContent':
          openEditModal(currentItem, { initialFocus: 'content' });
          closeContextMenu();
          return;
        case 'compareWithLatest':
          if (latestComparableTextItem && latestComparableTextItem.id !== currentItem.id) {
            openCompareModal?.([currentItem, latestComparableTextItem]);
          }
          closeContextMenu();
          return;
        case 'preview':
          openItemPreview(setPanelMode, currentItem);
          closeContextMenu();
          return;
        case 'open':
          await handleOpenItem(currentItem);
          closeContextMenu();
          return;
        case 'reveal':
          await handleRevealInFolder(currentItem);
          closeContextMenu();
          return;
        case 'share':
          openShareModal(currentItem);
          closeContextMenu();
          return;
        case 'sendToEmail': {
          closeContextMenu();
          try {
            const recipients = await sendClipboardItemViaEmail({
              itemId: currentItem.id,
              recipients: [],
            });
            showQuickAddFeedback({
              type: 'success',
              message: t('item.sentToEmailToast', { email: recipients || '' }),
            }, 2500);
          } catch (err) {
            console.error('[HistoryContextMenu] sendToEmail failed:', err);
            showQuickAddFeedback({
              type: 'error',
              message: t('item.sendEmailFailed', { error: String(err) }),
            }, 3000);
          }
          return;
        }
        case 'delete':
          if (!armDeleteConfirm('delete')) {
            showQuickAddFeedback({
              type: 'warning',
              message: t('item.confirmDelete'),
            }, 1700);
            return;
          }
          await deleteItem(currentItem);
          closeContextMenu();
          return;
        default:
          closeContextMenu();
      }
    } catch (error) {
      console.error('[HistoryContextMenu] action failed:', actionKey, error);
      closeContextMenu();
    }
  }, [
    contextMenuState,
    contextMenuItems,
    selectedItemIds,
    selectionAnchorIndexRef,
    handleMergeCopySelected,
    handleMergeToNote,
    handleOpenQuickTag,
    handleOpenQuickNote,
    openShareModal,
    setPanelMode,
    clearSelection,
    setSelectedItemIds,
    setFocusedIndex,
    armDeleteConfirm,
    deleteSelectedItems,
    handleCopy,
    handleCopyPlainText,
    handleCopyAndAutoPaste,
    toggleFavorite,
    showQuickAddFeedback,
    openEditModal,
    openCompareModal,
    latestComparableTextItem,
    t,
    language,
    handleOpenItem,
    handleRevealInFolder,
    deleteItem,
    closeContextMenu,
  ]);

  return {
    handleMergeCopySelected,
    handleMergeToNote,
    handleContextMenuAction,
  };
}
