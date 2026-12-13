import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Layers, Pencil, Plus, RotateCcw, SlidersHorizontal } from 'lucide-react';
import useClickOutsideDismiss from '../../../components/hooks/useClickOutsideDismiss';
import { hasActiveModalOverlay } from '../../../utils/domHelpers';

function AiActionTrack({
  t,
  actions,
  activeActionId,
  running,
  savingResult,
  scenarioMode,
  onExecuteAction,
  onOpenAddModal,
  onOpenEditModal,
  onToggleScenarioMode,
  onResetAll,
}) {
  const [showManageMenu, setShowManageMenu] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const manageMenuRef = useRef(null);

  const closeManageMenu = useCallback(() => {
    setShowManageMenu(false);
    setConfirmResetAll(false);
  }, []);

  useClickOutsideDismiss({
    isOpen: showManageMenu,
    wrapperRef: manageMenuRef,
    onDismiss: closeManageMenu,
  });

  useEffect(() => {
    if (!showManageMenu) return undefined;
    const handleMenuEscape = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
      if (event.key !== 'Escape') return;
      if (hasActiveModalOverlay()) return;
      event.preventDefault();
      event.stopPropagation();
      closeManageMenu();
    };
    window.addEventListener('keydown', handleMenuEscape, true);
    return () => window.removeEventListener('keydown', handleMenuEscape, true);
  }, [showManageMenu, closeManageMenu]);

  const handleResetAllClick = () => {
    if (!confirmResetAll) {
      setConfirmResetAll(true);
      return;
    }
    closeManageMenu();
    onResetAll();
  };

  return (
    <div className="ai-workspace-track-bar">
      <div className="ai-workspace-track">
        {actions.map((action) => {
          const isActive = action.id === activeActionId;
          return (
            <div
              key={action.id}
              className={`ai-workspace-chip ${isActive ? 'active' : ''} ${
                running && isActive ? 'running' : ''
              }`}
              onContextMenu={(e) => onOpenEditModal(action, e)}
            >
              <button
                type="button"
                className="ai-workspace-chip-run-btn"
                onClick={() => onExecuteAction(action)}
                disabled={running || savingResult}
                title={t('aiAssistant.chipTooltip', {
                  name: action.name,
                  defaultValue: `${action.name} (单击执行 · 右键编辑)`,
                })}
              >
                <span className="ai-workspace-chip-name">{action.name}</span>
              </button>
              <button
                type="button"
                className="ai-workspace-chip-edit-btn"
                onClick={(e) => onOpenEditModal(action, e)}
                title={t('aiAssistant.editAction')}
                aria-label={`${t('aiAssistant.editAction')}: ${action.name}`}
              >
                <Pencil size={11} />
              </button>
            </div>
          );
        })}
      </div>

      <div className="ai-workspace-track-controls">
        <button
          type="button"
          className="ai-workspace-track-icon-btn"
          onClick={() => {
            closeManageMenu();
            onOpenAddModal();
          }}
          title={t('aiAssistant.addAction')}
          aria-label={t('aiAssistant.addAction')}
        >
          <Plus size={14} />
        </button>

        <div className="ai-workspace-more-wrap" ref={manageMenuRef}>
          <button
            type="button"
            className={`ai-workspace-track-icon-btn ${showManageMenu ? 'active' : ''}`}
            onClick={() => {
              setShowManageMenu((prev) => {
                if (prev) setConfirmResetAll(false);
                return !prev;
              });
            }}
            title={t('aiAssistant.manageActions')}
            aria-label={t('aiAssistant.manageActions')}
            aria-expanded={showManageMenu}
          >
            <SlidersHorizontal size={13} />
          </button>

          {showManageMenu && (
            <div className="ai-workspace-dropdown-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                className="ai-workspace-dropdown-item"
                onClick={() => {
                  closeManageMenu();
                  onOpenAddModal();
                }}
              >
                <Plus size={13} />
                <span>{t('aiAssistant.addAction')}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="ai-workspace-dropdown-item"
                onClick={() => {
                  closeManageMenu();
                  onToggleScenarioMode();
                }}
              >
                <Layers size={13} />
                <span>
                  {scenarioMode === 'code_log'
                    ? t('aiAssistant.switchToGeneral', '切换为通用文本预设')
                    : t('aiAssistant.switchToCodeLog', '切换为代码/排错预设')}
                </span>
              </button>

              <div className="ai-workspace-dropdown-divider" />

              <button
                type="button"
                role="menuitem"
                className="ai-workspace-dropdown-item danger"
                onClick={handleResetAllClick}
              >
                <RotateCcw size={13} />
                <span>
                  {confirmResetAll
                    ? t('aiAssistant.resetAllConfirm')
                    : t('aiAssistant.resetAllActions')}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default memo(AiActionTrack);
