import { memo, useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { getOverlayPortalTarget } from '../../utils/domHelpers';
import { useTranslation } from 'react-i18next';
import { Pencil, X, Check } from 'lucide-react';
import useIsMounted from '../hooks/useIsMounted';
import useAnchoredPopover from './useAnchoredPopover';
import '../../styles/quick-note-popover.css';

const POPOVER_WIDTH = 320;
const POPOVER_HEIGHT = 116;
const VIEWPORT_PADDING = 12;
const GAP = 6;

function QuickNotePopover({
  item,
  anchorPosition,
  isMiniMode = false,
  onClose,
  onSaveNote,
}) {
  const { t } = useTranslation();
  const popoverRef = useRef(null);
  const inputRef = useRef(null);
  const backdropPointerDownRef = useRef(false);
  const mountedRef = useIsMounted();
  const itemNoteKey = `${item?.id ?? ''}\u0000${typeof item?.user_note === 'string' ? item.user_note : ''}`;
  const [prevItemNoteKey, setPrevItemNoteKey] = useState(itemNoteKey);
  const [noteInput, setNoteInput] = useState(() => (typeof item?.user_note === 'string' ? item.user_note : ''));
  const [busy, setBusy] = useState(false);

  if (itemNoteKey !== prevItemNoteKey) {
    setPrevItemNoteKey(itemNoteKey);
    setNoteInput(typeof item?.user_note === 'string' ? item.user_note : '');
  }

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [item?.id]);

  const handleSaveAndClose = useCallback(async () => {
    if (busy || !item) return;
    const trimmed = noteInput.trim();
    setBusy(true);
    try {
      await onSaveNote?.(item, trimmed);
      if (mountedRef.current) {
        onClose();
      }
    } catch (err) {
      console.error('[QuickNotePopover] Failed to save note:', err);
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }, [busy, item, mountedRef, noteInput, onClose, onSaveNote]);

  const handleKeyDown = useCallback((event) => {
    if (event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      void handleSaveAndClose();
    }
  }, [handleSaveAndClose]);

  const { positionStyle, placement } = useAnchoredPopover({
    isOpen: Boolean(item),
    popoverRef,
    anchorPosition,
    isMiniMode,
    width: POPOVER_WIDTH,
    estimatedHeight: POPOVER_HEIGHT,
    viewportPadding: VIEWPORT_PADDING,
    gap: GAP,
    onClose,
    canDismiss: !busy,
  });

  const portalTarget = getOverlayPortalTarget();
  if (!portalTarget) return null;

  return createPortal(
    <div
      className="quick-note-popover-portal popover-backdrop-catcher"
      onPointerDown={(e) => {
        e.stopPropagation();
        backdropPointerDownRef.current = e.target === e.currentTarget && !busy;
        if (backdropPointerDownRef.current) {
          e.preventDefault();
        }
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        const shouldClose = backdropPointerDownRef.current && e.target === e.currentTarget && !busy;
        backdropPointerDownRef.current = false;
        if (shouldClose) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div
        ref={popoverRef}
        className={`quick-note-popover-positioner placement-${placement}`}
        style={/** @type {import('react').CSSProperties} */ (positionStyle)}
      >
        <div
          className="quick-note-popover-card"
          role="dialog"
          aria-modal="true"
          aria-label={t('item.editNote')}
          tabIndex={-1}
        >
          <div className="quick-note-popover-header">
            <div className="quick-note-popover-title">
              <Pencil size={13} className="quick-note-popover-icon" />
              <span>{t('item.editNote')}</span>
            </div>
            <button
              type="button"
              className="quick-note-popover-close-btn"
              onClick={onClose}
              disabled={busy}
              aria-label={t('common.cancel')}
              title={t('common.cancel')}
            >
              <X size={13} />
            </button>
          </div>

          <div className="quick-note-popover-input-row">
            <input
              ref={inputRef}
              type="text"
              className="quick-note-popover-input"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t('edit.notePlaceholder')}
              maxLength={60}
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
            />
            {noteInput && (
              <button
                type="button"
                className="quick-note-popover-clear-btn"
                onClick={() => setNoteInput('')}
                disabled={busy}
                title={t('common.clear')}
                aria-label={t('common.clear')}
              >
                <X size={11} />
              </button>
            )}
            <button
              type="button"
              className="quick-note-popover-confirm-btn"
              onClick={() => void handleSaveAndClose()}
              disabled={busy}
              title={`${t('common.save')} (Enter)`}
              aria-label={`${t('common.save')} (Enter)`}
            >
              <Check size={13} />
            </button>
          </div>

          <div className="quick-note-popover-footer">
            <span className="quick-note-popover-shortcut-hint">
              Enter {t('common.save')} · Esc {t('common.cancel')}
            </span>
          </div>
        </div>
      </div>
    </div>,
    portalTarget,
  );
}

export default memo(QuickNotePopover);
