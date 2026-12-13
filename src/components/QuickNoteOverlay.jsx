import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Palette, X } from 'lucide-react';
import { saveQuickNote } from '../services/quickNoteService';
import { QUICK_INPUT_SOURCE } from '../utils/sourceConstants';
import useAppStore from '../store/useAppStore';
import { QUICK_NOTE_DRAFT_STORAGE_KEY } from '../constants/storageKeys';
import {
  GLASS_MAX,
  GLASS_MIN,
  GLASS_OPACITY_EVENT,
  GLASS_STEP,
  applyGlassOpacity,
  broadcastGlassOpacity,
  clampGlassOpacity,
  persistGlassOpacity,
  readStoredGlassOpacity,
} from '../utils/glassOpacity';

const DRAFT_KEY = QUICK_NOTE_DRAFT_STORAGE_KEY;
const NOTE_COLOR_KEY = 'qollect-quick-note-color-v1';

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
  try {
    const rawDraft = localStorage.getItem(DRAFT_KEY);
    return typeof rawDraft === 'string' ? rawDraft : '';
  } catch {
    return '';
  }
};

function QuickNoteOverlay({
  isOpen,
  isMiniMode = false,
  onClose,
  onSaved,
}) {
  const { t } = useTranslation();
  const hasPassword = useAppStore((s) => s.hasPassword);
  const textareaRef = useRef(null);
  const colorPanelRef = useRef(null);
  const overlayRef = useRef(null);
  const glassOpacityRef = useRef(readStoredGlassOpacity());
  const [prevOpenSync, setPrevOpenSync] = useState({ isOpen, hasPassword });
  const [content, setContent] = useState(() => (isOpen ? readDraftContent(hasPassword) : ''));
  const [noteColor, setNoteColor] = useState(() => {
    try {
      return normalizeNoteColorId(localStorage.getItem(NOTE_COLOR_KEY));
    } catch {
      return 'default';
    }
  });
  const [showColorPanel, setShowColorPanel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [glassOpacity, setGlassOpacity] = useState(() => readStoredGlassOpacity());
  const [showGlassIndicator, setShowGlassIndicator] = useState(false);
  const hideTimerRef = useRef(null);

  if (prevOpenSync.isOpen !== isOpen || prevOpenSync.hasPassword !== hasPassword) {
    setPrevOpenSync({ isOpen, hasPassword });
    if (isOpen) {
      setContent(readDraftContent(hasPassword));
    } else {
      setShowColorPanel(false);
      setSaveError('');
    }
  }

  useEffect(() => {
    if (!isOpen) return undefined;
    if (hasPassword) {
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {
        // Ignore storage failures.
      }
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
    const trimmed = content.trim();
    try {
      if (trimmed && !hasPassword) {
        localStorage.setItem(DRAFT_KEY, content);
      } else {
        localStorage.removeItem(DRAFT_KEY);
      }
    } catch {
      // Ignore storage failures.
    }
  }, [content, hasPassword, isOpen]);

  useEffect(() => {
    try {
      localStorage.setItem(NOTE_COLOR_KEY, noteColor);
    } catch {
      // Ignore storage failures.
    }
  }, [noteColor]);

  useEffect(() => {
    glassOpacityRef.current = glassOpacity;
    applyGlassOpacity(glassOpacity);
    persistGlassOpacity(glassOpacity);
  }, [glassOpacity]);

  useEffect(() => {
    const handleGlassSync = (event) => {
      const nextValue = Number(event?.detail);
      if (!Number.isFinite(nextValue)) return;
      const clamped = clampGlassOpacity(nextValue);
      setGlassOpacity((prev) => (prev === clamped ? prev : clamped));
    };
    window.addEventListener(GLASS_OPACITY_EVENT, handleGlassSync);
    return () => window.removeEventListener(GLASS_OPACITY_EVENT, handleGlassSync);
  }, []);

  useEffect(() => () => {
    clearTimeout(hideTimerRef.current);
  }, []);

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

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleWindowKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return;
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (showColorPanel) {
        setShowColorPanel(false);
        return;
      }
      if (!saving) {
        onClose?.();
      }
    };

    window.addEventListener('keydown', handleWindowKeyDown, true);
    return () => window.removeEventListener('keydown', handleWindowKeyDown, true);
  }, [isOpen, onClose, saving, showColorPanel]);

  const activeColor = useMemo(
    () => NOTE_COLORS.find((color) => color.id === noteColor) || NOTE_COLORS[0],
    [noteColor],
  );

  const clearDraft = useCallback(() => {
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      // Ignore storage failures.
    }
  }, []);

  const handleSave = useCallback(async () => {
    const trimmed = content.trim();
    if (!trimmed || saving) return;

    setSaving(true);
    setSaveError('');
    try {
      await saveQuickNote(trimmed, QUICK_INPUT_SOURCE, {
        autoFavorite: true,
      });
      clearDraft();
      setContent('');
      setShowColorPanel(false);
      onSaved?.();
    } catch (error) {
      const message = typeof error === 'string' ? error : (error?.message || String(error));
      setSaveError(t('quickInput.failed', { error: message }));
    } finally {
      setSaving(false);
    }
  }, [clearDraft, content, onSaved, saving, t]);

  const handleTextareaKeyDown = useCallback((event) => {
    if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!saving) {
        onClose?.();
      }
      return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void handleSave();
    }
  }, [handleSave, onClose, saving]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const el = overlayRef.current;
    if (!el) return undefined;

    const handleOverlayWheel = (event) => {
      const target = event.target;
      if (
        target instanceof HTMLElement
        && (
          target.closest('.quick-note-card-textarea')
          || target.closest('.quick-note-color-panel')
        )
      ) {
        return;
      }

      event.preventDefault();
      const delta = event.deltaY > 0 ? -GLASS_STEP : GLASS_STEP;
      const next = clampGlassOpacity(glassOpacityRef.current + delta);
      glassOpacityRef.current = next;
      setGlassOpacity(next);
      broadcastGlassOpacity(next);
      setShowGlassIndicator(true);
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => setShowGlassIndicator(false), 800);
    };

    el.addEventListener('wheel', handleOverlayWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleOverlayWheel);
  }, [isOpen]);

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
        className="quick-note-card"
        role="dialog"
        aria-modal="true"
        aria-label={t('quickInput.title')}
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
              <div className="glass-indicator quick-note-glass-indicator" data-tauri-drag-region="false">
                <div className="glass-indicator-track">
                  <div
                    className="glass-indicator-fill"
                    style={{ width: `${((glassOpacity - GLASS_MIN) / (GLASS_MAX - GLASS_MIN)) * 100}%` }}
                  />
                </div>
                <span className="glass-indicator-value">{Math.round(glassOpacity * 100)}%</span>
              </div>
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
