import { useCallback, useMemo, useRef, useState } from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';
import ModalShell from '../../../components/shared/ModalShell';
import {
  addAiAction,
  deleteAiAction,
  resetAiAction,
  updateAiAction,
} from '../utils/aiActionStorage';

function AiActionEditorModal({
  t,
  language,
  editingTarget,
  onClose,
  onSaved,
  onDeleted,
}) {
  const [formName, setFormName] = useState(() => (editingTarget ? editingTarget.name : ''));
  const [formPrompt, setFormPrompt] = useState(() => (editingTarget ? editingTarget.prompt : ''));
  const [formError, setFormError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const nameInputRef = useRef(null);

  const isFormDirty = useMemo(() => {
    const originalName = editingTarget ? editingTarget.name : '';
    const originalPrompt = editingTarget ? editingTarget.prompt : '';
    return formName !== originalName || formPrompt !== originalPrompt;
  }, [editingTarget, formName, formPrompt]);

  const requestClose = useCallback(() => {
    if (isFormDirty && !confirmDiscard) {
      setConfirmDiscard(true);
      setFormError(t('aiAssistant.discardConfirmHint'));
      return;
    }
    onClose();
  }, [confirmDiscard, isFormDirty, onClose, t]);

  const handleSave = () => {
    const trimmedName = formName.trim();
    const trimmedPrompt = formPrompt.trim();

    if (!trimmedName) {
      setConfirmDiscard(false);
      setFormError(t('aiAssistant.actionNamePlaceholder'));
      return;
    }
    if (!trimmedPrompt) {
      setConfirmDiscard(false);
      setFormError(t('aiAssistant.actionPromptPlaceholder'));
      return;
    }

    try {
      if (editingTarget) {
        updateAiAction(editingTarget.id, {
          name: trimmedName,
          prompt: trimmedPrompt,
        });
        onSaved(null);
      } else {
        const added = addAiAction({
          name: trimmedName,
          prompt: trimmedPrompt,
        });
        onSaved(added.id);
      }
      onClose();
    } catch (err) {
      setConfirmDiscard(false);
      setFormError(err?.message || t('aiAssistant.storageSaveFailed'));
    }
  };

  const handleDelete = () => {
    if (!editingTarget || editingTarget.isPreset) return;
    try {
      deleteAiAction(editingTarget.id);
      onDeleted(editingTarget.id);
      onClose();
    } catch (err) {
      setFormError(err?.message || t('aiAssistant.storageSaveFailed'));
    }
  };

  const handleReset = () => {
    if (!editingTarget || !editingTarget.isPreset) return;
    try {
      resetAiAction(editingTarget.id, language);
      onSaved(null);
      onClose();
    } catch (err) {
      setFormError(err?.message || t('aiAssistant.storageSaveFailed'));
    }
  };

  const title = editingTarget ? t('aiAssistant.editAction') : t('aiAssistant.addAction');

  return (
    <ModalShell
      isOpen
      portal
      priority={10}
      onClose={requestClose}
      canDismissByBackdrop
      overlayClassName="ai-workspace-modal-overlay"
      dialogClassName="ai-workspace-modal-card"
      ariaLabel={title}
      initialFocusRef={nameInputRef}
    >
      <div className="ai-workspace-modal-head">
        <span className="ai-workspace-modal-title">{title}</span>
        <button
          type="button"
          className="ai-workspace-modal-close"
          onClick={requestClose}
          title={t('common.close', '关闭')}
          aria-label={t('common.close', '关闭')}
        >
          <X size={14} />
        </button>
      </div>

      <div className="ai-workspace-modal-body">
        <label className="ai-workspace-modal-field">
          <span className="ai-workspace-modal-label">{t('aiAssistant.actionName')}</span>
          <input
            ref={nameInputRef}
            type="text"
            className="ai-workspace-modal-input"
            value={formName}
            maxLength={24}
            onChange={(e) => {
              setFormName(e.target.value);
              if (confirmDiscard) {
                setConfirmDiscard(false);
                setFormError('');
              }
            }}
            placeholder={t('aiAssistant.actionNamePlaceholder')}
          />
        </label>

        <label className="ai-workspace-modal-field">
          <span className="ai-workspace-modal-label">{t('aiAssistant.actionPrompt')}</span>
          <textarea
            className="ai-workspace-modal-textarea"
            value={formPrompt}
            rows={4}
            onChange={(e) => {
              setFormPrompt(e.target.value);
              if (confirmDiscard) {
                setConfirmDiscard(false);
                setFormError('');
              }
            }}
            placeholder={t('aiAssistant.actionPromptPlaceholder')}
          />
        </label>

        {formError && (
          <div className="ai-workspace-modal-error" role="alert">
            {formError}
          </div>
        )}
      </div>

      <div className="ai-workspace-modal-footer">
        <div className="ai-workspace-modal-footer-left">
          {editingTarget?.isPreset && (
            <button
              type="button"
              className="ai-workspace-modal-btn danger-link"
              onClick={handleReset}
            >
              <RotateCcw size={12} />
              <span>{t('aiAssistant.resetAction')}</span>
            </button>
          )}
          {editingTarget && !editingTarget.isPreset && (
            <button
              type="button"
              className="ai-workspace-modal-btn danger-link"
              onClick={handleDelete}
            >
              <Trash2 size={12} />
              <span>{t('aiAssistant.deleteAction')}</span>
            </button>
          )}
        </div>

        <div className="ai-workspace-modal-footer-right">
          <button
            type="button"
            className="ai-workspace-modal-btn secondary"
            onClick={requestClose}
          >
            {confirmDiscard ? t('editModal.discardChangesConfirm') : t('common.cancel')}
          </button>
          <button
            type="button"
            className="ai-workspace-modal-btn primary"
            onClick={handleSave}
          >
            {t('common.save')}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export default AiActionEditorModal;
