import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Palette, X } from 'lucide-react';
import { saveQuickNote } from '../services/quickNoteService';
import { QUICK_INPUT_SOURCE } from '../utils/sourceConstants';
import useAppStore from '../store/useAppStore';
import {
  QUICK_NOTE_COLOR_STORAGE_KEY,
  QUICK_NOTE_DRAFT_STORAGE_KEY,
} from '../constants/storageKeys';
import {
  safeGetStorageItem,
  safeRemoveStorageItem,
  safeSetStorageItem,
} from '../utils/safeStorage';
import useGlassOpacityWheel from '../hooks/useGlassOpacityWheel';
import useIsMounted from './hooks/useIsMounted';
import useModalLayer from './hooks/useModalLayer';
import GlassIndicator from './shared/GlassIndicator';

const NOTE_COLORS = [
  {
    id: 'default',
    bg: 'var(--quick-input-bg)',
    fg: 'var(--text-primary)',
    muted: 'var(--text-secondary)',
    placeholder: 'var(--text-tertiary)',
    swatch: 'var(--quick-note-swatch-default)',
  },
  {
    id: 'amber',
    bg: 'var(--quick-note-amber-bg)',
    fg: 'var(--quick-note-amber-fg)',
    muted: 'var(--quick-note-amber-muted)',
    placeholder: 'var(--quick-note-amber-placeholder)',
    swatch: 'var(--quick-note-swatch-amber)',
  },
  {
    id: 'mint',
    bg: 'var(--quick-note-mint-bg)',
    fg: 'var(--quick-note-mint-fg)',
    muted: 'var(--quick-note-mint-muted)',
    placeholder: 'var(--quick-note-mint-placeholder)',
    swatch: 'var(--quick-note-swatch-mint)',
  },
  {
    id: 'sky',
    bg: 'var(--quick-note-sky-bg)',
    fg: 'var(--quick-note-sky-fg)',
    muted: 'var(--quick-note-sky-muted)',
    placeholder: 'var(--quick-note-sky-placeholder)',
    swatch: 'var(--quick-note-swatch-sky)',
  },
  {
    id: 'rose',
    bg: 'var(--quick-note-rose-bg)',
    fg: 'var(--quick-note-rose-fg)',
    muted: 'var(--quick-note-rose-muted)',
    placeholder: 'var(--quick-note-rose-placeholder)',
    swatch: 'var(--quick-note-swatch-rose)',
  },
];

const normalizeNoteColorId = (value) => (
  NOTE_COLORS.some((color) => color.id === value) ? value : 'default'
);

const readDraftContent = (hasPassword) => {
  if (hasPassword) return '';
  const rawDraft = safeGetStorageItem(QUICK_NOTE_DRAFT_STORAGE_KEY, '');
  return typeof rawDraft === 'string' ? rawDraft : '';
};

const shouldIgnoreOverlayWheel = (target) => (
  target instanceof HTMLElement
  && Boolean(
    target.closest('.quick-note-card-textarea')
    || target.closest('.quick-note-color-panel'),
  )
);

function QuickNoteOverlay({
  isOpen,
  isMiniMode = false,
  onClose,
  onSaved,
}) {
  const { t } = useTranslation();
  const hasPassword = useAppStore((s) => s.hasPassword);
  const textareaRef = useRef(null);
  const dialogRef = useRef(null);
  const colorPanelRef = useRef(null);
  const overlayRef = useRef(null);
  const mountedRef = useIsMounted();

  const [prevOpenSync, setPrevOpenSync] = useState({ isOpen, hasPassword });
  const [content, setContent] = useState(() => (isOpen ? readDraftContent(hasPassword) : ''));
  const [noteColor, setNoteColor] = useState(() => (
    normalizeNoteColorId(safeGetStorageItem(QUICK_NOTE_COLOR_STORAGE_KEY, 'default'))
  ));
  const [showColorPanel, setShowColorPanel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const { glassOpacity, showIndicator: showGlassIndicator } = useGlassOpacityWheel({
    targetRef: overlayRef,
    enabled: isOpen,
    shouldIgnoreTarget: shouldIgnoreOverlayWheel,
  });

  if (prevOpenSync.isOpen !== isOpen || prevOpenSync.hasPassword !== hasPassword) {
    setPrevOpenSync({ isOpen, hasPassword });
    if (isOpen) {
      setContent(readDraftContent(hasPassword));
    } else {
      setShowColorPanel(false);
      setSaveError('');
    }
  }

  useModalLayer({
    isOpen,
    containerRef: dialogRef,
    onDismiss: () => {
      if (showColorPanel) {
        setShowColorPanel(false);
        return;
      }
      if (!saving) {
        onClose?.();
      }
    },
    canDismiss: () => showColorPanel || !saving,
    autoFocus: false,
    priority: 10,
  });

  useEffect(() => {
    if (!isOpen) return undefined;
    if (hasPassword) {
      safeRemoveStorageItem(QUICK_NOTE_DRAFT_STORAGE_KEY);
    }
    const timer = window.setTimeout(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.focus();
      const end = textarea.value.length;
      textarea.setSelectionRange(end, end);
    }, 30);
    return () => window.clearTimeout(timer);
  }, [hasPassword, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (content.trim() && !hasPassword) {
      safeSetStorageItem(QUICK_NOTE_DRAFT_STORAGE_KEY, content);
    } else {
      safeRemoveStorageItem(QUICK_NOTE_DRAFT_STORAGE_KEY);
    }
  }, [content, hasPassword, isOpen]);

  useEffect(() => {
    safeSetStorageItem(QUICK_NOTE_COLOR_STORAGE_KEY, noteColor);
  }, [noteColor]);

  useEffect(() => {
    if (!isOpen || !showColorPanel) return undefined;

    const handlePointerDown = (event) => {
      if (!colorPanelRef.current?.contains(event.target)) {
        setShowColorPanel(false);
      }
    };

    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen, showColorPanel]);

  const activeColor = useMemo(
    () => NOTE_COLORS.find((color) => color.id === noteColor) || NOTE_COLORS[0],
    [noteColor],
  );

  const handleSave = useCallback(async () => {
    const trimmed = content.trim();
    if (!trimmed || saving) return;

    setSaving(true);
    setSaveError('');
    try {
      await saveQuickNote(trimmed, QUICK_INPUT_SOURCE, {
        autoFavorite: true,
      });
      safeRemoveStorageItem(QUICK_NOTE_DRAFT_STORAGE_KEY);
      if (!mountedRef.current) return;
      setContent('');
      setShowColorPanel(false);
      onSaved?.();
    } catch (error) {
      if (!mountedRef.current) return;
      const message = typeof error === 'string' ? error : (error?.message || String(error));
      setSaveError(t('quickInput.failed', { error: message }));
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }, [content, mountedRef, onSaved, saving, t]);

  const handleTextareaKeyDown = useCallback((event) => {
    if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void handleSave();
    }
  }, [handleSave]);

  if (!isOpen) return null;

  return (
    <div
      ref={overlayRef}
      className={`quick-note-overlay ${isMiniMode ? 'mini' : ''}`.trim()}
      data-modal-overlay="true"
      role="presentation"
      onClick={() => {
        if (!saving) {
          onClose?.();
        }
      }}
    >
      <section
        ref={dialogRef}
        className="quick-note-card"
        role="dialog"
        aria-modal="true"
        aria-label={t('quickInput.title')}
        tabIndex={-1}
        style={{
          '--quick-note-card-bg': activeColor.bg,
          '--quick-note-card-fg': activeColor.fg,
          '--quick-note-card-muted': activeColor.muted,
          '--quick-note-card-placeholder': activeColor.placeholder,
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="quick-note-card-header">
          <div className="quick-note-card-drag-area" data-tauri-drag-region>
            <div className="quick-note-card-heading" data-tauri-drag-region="false">
              <span className="quick-note-card-kicker">
                {t('quickInput.overlayTipCollection')}
              </span>
            </div>
            {showGlassIndicator && (
              <GlassIndicator
                opacity={glassOpacity}
                className="quick-note-glass-indicator"
                noDrag
              />
            )}
            <div className="quick-note-card-drag-hitbox" data-tauri-drag-region aria-hidden="true" />
          </div>
          <div className="quick-note-card-actions">
            <div
              className={`quick-note-color-wrap ${showColorPanel ? 'open' : ''}`}
              ref={colorPanelRef}
              data-tauri-drag-region="false"
            >
              <button
                type="button"
                className="quick-note-icon-btn"
                title={t('quickInput.colorPanel')}
                aria-label={t('quickInput.colorPanel')}
                aria-expanded={showColorPanel}
                data-tauri-drag-region="false"
                onClick={() => setShowColorPanel((prev) => !prev)}
              >
                <Palette size={14} />
              </button>
              {showColorPanel && (
                <div className="quick-note-color-panel">
                  {NOTE_COLORS.map((color) => (
                    <button
                      key={color.id}
                      type="button"
                      className={`quick-note-color-dot ${noteColor === color.id ? 'active' : ''}`}
                      style={{ '--quick-note-dot': color.swatch }}
                      title={t(`quickInput.colors.${color.id}`, { defaultValue: color.id })}
                      aria-label={t(`quickInput.colors.${color.id}`, { defaultValue: color.id })}
                      data-tauri-drag-region="false"
                      onClick={() => {
                        setNoteColor(color.id);
                        setShowColorPanel(false);
                      }}
                    >
                      {noteColor === color.id && <Check size={11} strokeWidth={2.4} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              className="quick-note-icon-btn"
              title={t('titlebar.close')}
              aria-label={t('titlebar.close')}
              data-tauri-drag-region="false"
              onClick={() => {
                if (!saving) {
                  onClose?.();
                }
              }}
            >
              <X size={14} />
            </button>
          </div>
        </header>

        <div className="quick-note-card-body">
          <textarea
            ref={textareaRef}
            className="quick-note-card-textarea"
            value={content}
            onChange={(event) => {
              setContent(event.target.value);
              if (saveError) {
                setSaveError('');
              }
            }}
            onKeyDown={handleTextareaKeyDown}
            placeholder={t('quickInput.placeholder')}
            rows={isMiniMode ? 6 : 7}
          />
          {saveError && (
            <div className="quick-note-card-error" role="alert">
              {saveError}
            </div>
          )}
        </div>

        <footer className="quick-note-card-footer">
          <div className="quick-note-card-hints" aria-hidden="true">
            <span>{t('quickInput.enterHint')}</span>
            <span>{t('quickInput.newlineHint')}</span>
            <span>{t('quickInput.closeHint')}</span>
          </div>
          <button
            type="button"
            className="quick-note-save-btn"
            disabled={!content.trim() || saving}
            onClick={() => void handleSave()}
          >
            {saving ? t('quickInput.saving') : t('quickInput.overlaySubmit')}
          </button>
        </footer>
      </section>
    </div>
  );
}

export default QuickNoteOverlay;
