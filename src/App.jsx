import { useEffect, useState, useRef, useCallback, lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import useAppStore from './store/useAppStore';
import { useTheme } from './hooks/useTheme';
import useWindowLayoutController from './hooks/useWindowLayoutController';
import useAppRuntimeEvents from './hooks/useAppRuntimeEvents';
import DragDrop from './DragDrop';
import TitleBar from './components/TitleBar';
import HistoryStream from './components/HistoryStream';
import PolymorphicPanel from './components/Panel';
import ReleaseNotesModal from './components/ReleaseNotesModal';
import AppUpdateBanner from './components/AppUpdateBanner';
import { ModalErrorBoundary } from './components/shared/ModalShell';

const Settings = lazy(() => import('./Settings'));
const LockScreen = lazy(() => import('./LockScreen'));
const EditModal = lazy(() => import('./EditModal'));
const TextCompareModal = lazy(() => import('./components/TextCompareModal/TextCompareModal'));
const ShareModal = lazy(() => import('./components/ShareModal/ShareModal'));
const QuickNoteOverlay = lazy(() => import('./components/QuickNoteOverlay'));
const GuidedTour = lazy(() => import('./components/GuidedTour/GuidedTour'));
const ShortcutHelpOverlay = lazy(() => import('./components/ShortcutHelpOverlay'));

function AppLockGate({ children }) {
  const lockStatusLoaded = useAppStore((s) => s.lockStatusLoaded);
  const isLocked = useAppStore((s) => s.isLocked);
  const hasPassword = useAppStore((s) => s.hasPassword);
  const setIsLocked = useAppStore((s) => s.setIsLocked);
  const loadItems = useAppStore((s) => s.loadItems);
  const loadConfigs = useAppStore((s) => s.loadConfigs);

  if (!lockStatusLoaded) {
    return null;
  }

  if (isLocked && hasPassword) {
    return (
      <Suspense fallback={null}>
        <LockScreen
          onUnlock={() => {
            setIsLocked(false);
            loadConfigs({ applyStartupView: true, allowUnlock: true })
              .catch(() => {})
              .finally(() => {
                void loadItems();
              });
          }}
        />
      </Suspense>
    );
  }

  return children;
}

function AppThemeEffectHost() {
  const themeMode = useAppStore((s) => s.themeMode);
  const { setThemeMode: applyTheme } = useTheme(themeMode);

  useEffect(() => {
    applyTheme(themeMode);
  }, [themeMode, applyTheme]);

  return null;
}

const resolveAutoPasteFallbackMessage = (t, reason, target) => {
  const safeTarget = typeof target === 'string' && target.trim() ? target.trim() : '';
  switch (reason) {
    case 'target_elevated_uipi':
      return safeTarget
        ? t('item.autoPasteFallback.elevatedWithTarget', { target: safeTarget })
        : t('item.autoPasteFallback.elevated');
    case 'no_target_window':
      return t('item.autoPasteFallback.noTarget');
    case 'focus_transfer_failed':
    case 'foreground_mismatch':
      return t('item.autoPasteFallback.focusFailed');
    case 'unsupported_platform':
      return t('item.autoPasteFallback.unsupported');
    case 'send_input_failed':
    case 'gui_dispatch_failed':
      return t('item.autoPasteFallback.inputFailed');
    default:
      return null;
  }
};

function AppCopyFeedbackHost({ showAppFeedback }) {
  const { t } = useTranslation();
  const copiedItemId = useAppStore((s) => s.copiedItemId);
  const copyFeedbackSource = useAppStore((s) => s.copyFeedbackSource);
  const copyFeedbackToken = useAppStore((s) => s.copyFeedbackToken);
  const lastCopyWasAutoPaste = useAppStore((s) => s.lastCopyWasAutoPaste);
  const lastAutoPasteReason = useAppStore((s) => s.lastAutoPasteReason);
  const lastAutoPasteTarget = useAppStore((s) => s.lastAutoPasteTarget);

  useEffect(() => {
    if (!copiedItemId) return undefined;

    if (String(copiedItemId).startsWith('merged-')) {
      const count = String(copiedItemId).replace('merged-', '');
      showAppFeedback(t('multiSelect.mergeCopyFeedback', { count }), 'success', 1600);
      return undefined;
    }

    if (!lastCopyWasAutoPaste && lastAutoPasteReason) {
      const fallbackMsg = resolveAutoPasteFallbackMessage(t, lastAutoPasteReason, lastAutoPasteTarget);
      if (fallbackMsg) {
        showAppFeedback(fallbackMsg, 'warning', 2600);
        return undefined;
      }
    }

    const channelKey = copyFeedbackSource || 'global';
    const channelLabel = t(`feedback.channel.${channelKey}`, { defaultValue: t('feedback.channel.global') });
    const actionLabel = lastCopyWasAutoPaste ? t('item.autoPasted') : t('item.copied');
    showAppFeedback(`${actionLabel} - ${channelLabel}`, 'success', 1400);

    return undefined;
  }, [
    copiedItemId,
    copyFeedbackToken,
    copyFeedbackSource,
    lastCopyWasAutoPaste,
    lastAutoPasteReason,
    lastAutoPasteTarget,
    showAppFeedback,
    t,
  ]);

  return null;
}

function AppUiOverlayHost({
  showShortcutHelp,
  onCloseShortcutHelp,
}) {
  const { t } = useTranslation();
  const showSettings = useAppStore((s) => s.showSettings);
  const showEditModal = useAppStore((s) => s.showEditModal);
  const editingItem = useAppStore((s) => s.editingItem);
  const editModalInitialFocus = useAppStore((s) => s.editModalInitialFocus);
  const compareModalItems = useAppStore((s) => s.compareModalItems);
  const isMiniMode = useAppStore((s) => s.isMiniMode);
  const themeMode = useAppStore((s) => s.themeMode);
  const tourActive = useAppStore((s) => s.tourActive);
  const shareModalItem = useAppStore((s) => s.shareModalItem);
  const shareResult = useAppStore((s) => s.shareResult);
  const shareLoading = useAppStore((s) => s.shareLoading);
  const shareError = useAppStore((s) => s.shareError);
  const sharePendingConfirm = useAppStore((s) => s.sharePendingConfirm);

  const loadConfigs = useAppStore((s) => s.loadConfigs);
  const setShowSettings = useAppStore((s) => s.setShowSettings);
  const setThemeMode = useAppStore((s) => s.setThemeMode);
  const handleEditModalSave = useAppStore((s) => s.handleEditModalSave);
  const handleEditModalCancel = useAppStore((s) => s.handleEditModalCancel);
  const closeCompareModal = useAppStore((s) => s.closeCompareModal);
  const swapCompareModalItems = useAppStore((s) => s.swapCompareModalItems);
  const closeShareModal = useAppStore((s) => s.closeShareModal);
  const retryShare = useAppStore((s) => s.retryShare);
  const confirmShareUpload = useAppStore((s) => s.confirmShareUpload);
  const completeTour = useAppStore((s) => s.completeTour);
  const closeLabel = t('common.close');

  return (
    <>
      {showSettings && (
        <ModalErrorBoundary onClose={() => setShowSettings(false)} closeLabel={closeLabel}>
          <Suspense fallback={null}>
            <Settings
              onClose={() => setShowSettings(false)}
              themeMode={themeMode}
              onThemeModeChange={setThemeMode}
              onConfigChange={loadConfigs}
            />
          </Suspense>
        </ModalErrorBoundary>
      )}

      {showShortcutHelp && (
        <ModalErrorBoundary onClose={onCloseShortcutHelp} closeLabel={closeLabel}>
          <Suspense fallback={null}>
            <ShortcutHelpOverlay
              isOpen={showShortcutHelp}
              onClose={onCloseShortcutHelp}
            />
          </Suspense>
        </ModalErrorBoundary>
      )}

      {showEditModal && (
        <ModalErrorBoundary onClose={handleEditModalCancel} closeLabel={closeLabel}>
          <Suspense fallback={null}>
            <EditModal
              item={editingItem}
              initialFocus={editModalInitialFocus}
              isMiniMode={isMiniMode}
              onSave={handleEditModalSave}
              onCancel={handleEditModalCancel}
            />
          </Suspense>
        </ModalErrorBoundary>
      )}

      {Array.isArray(compareModalItems) && compareModalItems.length === 2 && (
        <ModalErrorBoundary onClose={closeCompareModal} closeLabel={closeLabel}>
          <Suspense fallback={null}>
            <TextCompareModal
              items={compareModalItems}
              isMiniMode={isMiniMode}
              onSwap={swapCompareModalItems}
              onClose={closeCompareModal}
            />
          </Suspense>
        </ModalErrorBoundary>
      )}

      {shareModalItem && (
        <ModalErrorBoundary onClose={closeShareModal} closeLabel={closeLabel}>
          <Suspense fallback={null}>
            <ShareModal
              key={shareModalItem.id}
              item={shareModalItem}
              shareResult={shareResult}
              shareLoading={shareLoading}
              shareError={shareError}
              pendingConfirm={sharePendingConfirm}
              onClose={closeShareModal}
              onRetry={retryShare}
              onConfirmUpload={confirmShareUpload}
            />
          </Suspense>
        </ModalErrorBoundary>
      )}

      {tourActive && (
        <ModalErrorBoundary onClose={completeTour} closeLabel={closeLabel}>
          <Suspense fallback={null}>
            <GuidedTour />
          </Suspense>
        </ModalErrorBoundary>
      )}
    </>
  );
}

function App() {
  const { t, i18n } = useTranslation();
  const appFeedbackTimerRef = useRef(null);

  const [appFeedback, setAppFeedback] = useState(null);
  const [showShortcutHelp, setShowShortcutHelp] = useState(false);

  const isLocked = useAppStore((s) => s.isLocked);
  const isQuickInputOpen = useAppStore((s) => s.isQuickInputOpen);
  const toggleQuickInput = useAppStore((s) => s.toggleQuickInput);
  const closeQuickInput = useAppStore((s) => s.closeQuickInput);
  const [prevLocked, setPrevLocked] = useState(isLocked);
  if (isLocked !== prevLocked) {
    setPrevLocked(isLocked);
    if (isLocked) {
      setShowShortcutHelp(false);
    }
  }

  const loadItems = useAppStore((s) => s.loadItems);
  const backFromPreview = useAppStore((s) => s.backFromPreview);

  const showAppFeedback = useCallback((text, type = 'info', duration = 1200) => {
    if (!text) return;
    setAppFeedback({ type, text });
    if (appFeedbackTimerRef.current) {
      clearTimeout(appFeedbackTimerRef.current);
    }
    appFeedbackTimerRef.current = setTimeout(() => {
      setAppFeedback(null);
      appFeedbackTimerRef.current = null;
    }, duration);
  }, []);

  useEffect(() => () => {
    if (appFeedbackTimerRef.current) {
      clearTimeout(appFeedbackTimerRef.current);
      appFeedbackTimerRef.current = null;
    }
  }, []);

  useAppRuntimeEvents({
    t,
    i18n,
    showAppFeedback,
    showShortcutHelp,
    setShowShortcutHelp,
  });

  const {
    workspaceRef,
    isAlwaysOnTop,
    isMiniMode,
    rightPanelEnabled,
    activeViewMode,
    showHistoryStream,
    showPanelPane,
    shouldRenderHistoryPane,
    shouldRenderPanelPane,
    previewOverlayActive,
    toggleWindowAlwaysOnTop,
    handleSelectViewMode,
    handleResizeStart,
  } = useWindowLayoutController({ t, showAppFeedback });

  const handleQuickInputSaved = useCallback(() => {
    closeQuickInput();
    showAppFeedback(t('editModal.savedToast'), 'success', 1200);
  }, [closeQuickInput, showAppFeedback, t]);

  return (
    <>
      <AppThemeEffectHost />
      <AppLockGate>
        <AppCopyFeedbackHost showAppFeedback={showAppFeedback} />
        <div
          className={`app view-mode-${activeViewMode} ${isMiniMode ? 'mini-mode' : ''} ${!isMiniMode && !rightPanelEnabled ? 'panel-hidden' : ''} ${isQuickInputOpen ? 'quick-note-open' : ''}`.trim()}
          role="application"
          aria-label={t('app.title')}
        >
          <AppUiOverlayHost
            showShortcutHelp={showShortcutHelp}
            onCloseShortcutHelp={() => setShowShortcutHelp(false)}
          />
          <DragDrop onItemAdded={loadItems} />

          <TitleBar
            isAlwaysOnTop={isAlwaysOnTop}
            onToggleAlwaysOnTop={toggleWindowAlwaysOnTop}
            onOpenQuickInput={toggleQuickInput}
            isQuickInputOpen={isQuickInputOpen}
            isMiniMode={isMiniMode}
            onSelectViewMode={handleSelectViewMode}
          />

          {isQuickInputOpen && (
            <ModalErrorBoundary onClose={closeQuickInput} closeLabel={t('common.close')}>
              <Suspense fallback={null}>
                <QuickNoteOverlay
                  isOpen={isQuickInputOpen}
                  isMiniMode={isMiniMode}
                  onClose={closeQuickInput}
                  onSaved={handleQuickInputSaved}
                />
              </Suspense>
            </ModalErrorBoundary>
          )}

          <div
            ref={workspaceRef}
            className={`workspace ${previewOverlayActive ? 'preview-overlay-active' : ''}`.trim()}
            onClick={previewOverlayActive ? (e) => {
              const path = e.nativeEvent?.composedPath ? e.nativeEvent.composedPath() : [];
              const isInsidePanel = path.some((el) => (
                el instanceof Element
                && (el.classList.contains('polymorphic-panel') || el.classList.contains('workspace-panel-host'))
              ));
              const targetEl = e.target instanceof Element ? e.target : null;
              if (isInsidePanel || targetEl?.closest('.polymorphic-panel') || targetEl?.closest('.workspace-panel-host')) {
                return;
              }
              backFromPreview();
            } : undefined}
          >
            {shouldRenderHistoryPane && (
              <HistoryStream
                style={{
                  width: isMiniMode || !showPanelPane || previewOverlayActive ? '100%' : 'var(--workspace-history-split-width, 340px)',
                  display: !showHistoryStream ? 'none' : undefined,
                }}
              />
            )}
            {!isMiniMode && showHistoryStream && showPanelPane && !previewOverlayActive && (
              <div className="resize-handle" onMouseDown={handleResizeStart} />
            )}
            {shouldRenderPanelPane && (
              <div
                className={`workspace-panel-host ${showPanelPane ? '' : 'is-hidden'}`.trim()}
                aria-hidden={!showPanelPane}
                onClick={(e) => e.stopPropagation()}
              >
                <PolymorphicPanel />
              </div>
            )}
          </div>

          {appFeedback && (
            <div className={`app-feedback-toast ${appFeedback.type}`} role="status" aria-live="polite">
              {appFeedback.text}
            </div>
          )}

          <ReleaseNotesModal />
          <AppUpdateBanner />
        </div>
      </AppLockGate>
    </>
  );
}

export default App;
