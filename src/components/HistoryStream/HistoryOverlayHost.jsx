import { lazy, memo, Suspense } from 'react';
import QuickTagPopover from '../shared/QuickTagPopover';
import QuickNotePopover from '../shared/QuickNotePopover';

const HistoryContextMenu = lazy(() => import('./HistoryContextMenu'));

function HistoryOverlayHost({
  t,
  contextMenuState,
  contextMenuRef,
  autoPasteOnDoubleClick,
  emailRelayEnabled,
  canCompareWithLatest = false,
  onContextMenuAction,
  quickTagPopoverState,
  quickTagUserTags,
  isMiniMode,
  onCloseQuickTag,
  onUpdateTags,
  onAddTag,
  onRemoveTag,
  quickNotePopoverState,
  onCloseQuickNote,
  onSaveQuickNote,
}) {
  return (
    <>
      {contextMenuState && (
        <Suspense fallback={null}>
          <HistoryContextMenu
            state={contextMenuState}
            menuRef={contextMenuRef}
            t={t}
            enableQuickPaste={autoPasteOnDoubleClick}
            emailRelayEnabled={emailRelayEnabled}
            canCompareWithLatest={canCompareWithLatest}
            onAction={onContextMenuAction}
          />
        </Suspense>
      )}

      {quickTagPopoverState && (
        <QuickTagPopover
          item={quickTagPopoverState.item}
          anchorPosition={quickTagPopoverState.anchorPosition}
          availableUserTags={quickTagUserTags}
          isMiniMode={isMiniMode}
          onClose={onCloseQuickTag}
          onUpdateTags={onUpdateTags}
          onAddTag={onAddTag}
          onRemoveTag={onRemoveTag}
        />
      )}

      {quickNotePopoverState && (
        <QuickNotePopover
          item={quickNotePopoverState.item}
          anchorPosition={quickNotePopoverState.anchorPosition}
          isMiniMode={isMiniMode}
          onClose={onCloseQuickNote}
          onSaveNote={onSaveQuickNote}
        />
      )}
    </>
  );
}

export default memo(HistoryOverlayHost);
