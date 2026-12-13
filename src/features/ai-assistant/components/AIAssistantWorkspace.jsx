import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { applyAccentColor } from '../../../hooks/useTheme';
import useAiWorkspaceSession from '../hooks/useAiWorkspaceSession';
import AiWorkspaceHeader from './AiWorkspaceHeader';
import AiActionTrack from './AiActionTrack';
import AiResultCanvas from './AiResultCanvas';
import AiActionEditorModal from './AiActionEditorModal';
import './AIAssistantWorkspace.css';

function AIAssistantWorkspace({
  item,
  sourceText = '',
  sourceType = 'text',
  onClose,
  onItemUpdated,
  onFeedback,
}) {
  const { t, i18n } = useTranslation();
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingTarget, setEditingTarget] = useState(null);

  useEffect(() => {
    applyAccentColor();
  }, []);

  const session = useAiWorkspaceSession({
    item,
    sourceText,
    sourceType,
    language: i18n.language,
    t,
    onItemUpdated,
    onFeedback,
  });

  const handleOpenAddModal = useCallback(() => {
    setEditingTarget(null);
    setEditModalOpen(true);
  }, []);

  const handleOpenEditModal = useCallback((action, e) => {
    e?.preventDefault();
    e?.stopPropagation();
    setEditingTarget(action);
    setEditModalOpen(true);
  }, []);

  const handleCloseEditorModal = useCallback(() => {
    setEditModalOpen(false);
  }, []);

  const handleActionSaved = useCallback((newActionId) => {
    session.reloadActions();
    if (newActionId) {
      session.setActiveActionId(newActionId);
    }
  }, [session]);

  const handleActionDeleted = useCallback((deletedId) => {
    const nextList = session.reloadActions();
    if (session.activeActionId === deletedId) {
      session.setActiveActionId(nextList[0]?.id || null);
    }
  }, [session]);

  return (
    <div
      className="ai-workspace-root"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <AiWorkspaceHeader
        t={t}
        scenarioMode={session.scenarioMode}
        sourceType={sourceType}
        sourceLength={sourceText.length}
        onClose={onClose}
      />

      <AiActionTrack
        t={t}
        actions={session.actions}
        activeActionId={session.activeActionId}
        running={session.running}
        savingResult={session.savingResult}
        scenarioMode={session.scenarioMode}
        onExecuteAction={session.handleExecuteAction}
        onOpenAddModal={handleOpenAddModal}
        onOpenEditModal={handleOpenEditModal}
        onToggleScenarioMode={session.handleToggleScenarioMode}
        onResetAll={session.handleResetAll}
      />

      <AiResultCanvas
        t={t}
        sourceText={sourceText}
        running={session.running}
        errorText={session.errorText}
        resultText={session.resultText}
        activeAction={session.activeAction}
        responseMeta={session.responseMeta}
        copied={session.copied}
        savingResult={session.savingResult}
        replacedSuccess={session.replacedSuccess}
        savedNewSuccess={session.savedNewSuccess}
        canReplaceOriginal={session.canReplaceOriginal}
        resultCardRef={session.resultCardRef}
        onExecuteAction={session.handleExecuteAction}
        onCopyResult={session.handleCopyResult}
        onSaveAsNew={session.handleSaveAsNew}
        onReplaceOriginal={session.handleReplaceOriginal}
      />

      {editModalOpen && (
        <AiActionEditorModal
          key={editingTarget?.id || 'new-action'}
          t={t}
          language={i18n.language}
          editingTarget={editingTarget}
          onClose={handleCloseEditorModal}
          onSaved={handleActionSaved}
          onDeleted={handleActionDeleted}
        />
      )}
    </div>
  );
}

export default AIAssistantWorkspace;
