import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  getAiActions,
  resetAllAiActions,
  detectContentType,
} from '../utils/aiActionStorage';
import { runCustomAiAction } from '../services/promptAssistantService';
import useAppStore from '../../../store/useAppStore';
import useIsMounted from '../../../components/hooks/useIsMounted';

/**
 * Manages AI Workspace execution session, scenario mode, actions list, and result persistence.
 * Keeps language switches non-destructive so active results are never wiped on locale change.
 */
export function useAiWorkspaceSession({
  item,
  sourceText,
  sourceType,
  language,
  t,
  onItemUpdated,
  onFeedback,
}) {
  const handleCopyPlainText = useAppStore((s) => s.handleCopyPlainText);
  const updateItemContent = useAppStore((s) => s.updateItemContent);
  const detectedInitialMode = useMemo(
    () => detectContentType(sourceText, sourceType),
    [sourceText, sourceType],
  );
  const [scenarioMode, setScenarioMode] = useState(detectedInitialMode);
  const [actions, setActions] = useState(() =>
    getAiActions({ mode: detectedInitialMode, sourceText, sourceType, language }),
  );
  const [activeActionId, setActiveActionId] = useState(null);

  const [resultText, setResultText] = useState('');
  const [running, setRunning] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [copied, setCopied] = useState(false);
  const [savingResult, setSavingResult] = useState(false);
  const [replacedSuccess, setReplacedSuccess] = useState(false);
  const [savedNewSuccess, setSavedNewSuccess] = useState(false);
  const [responseMeta, setResponseMeta] = useState({ model: '', itemId: null });

  const resultCardRef = useRef(null);
  const mountedRef = useIsMounted();
  const actionRunSeqRef = useRef(0);
  const lastReplacedRef = useRef({ itemId: null, text: '' });
  const languageRef = useRef(language);
  const scenarioModeRef = useRef(scenarioMode);
  const sourceContextRef = useRef({ sourceText, sourceType });

  useEffect(() => {
    languageRef.current = language;
    scenarioModeRef.current = scenarioMode;
    sourceContextRef.current = { sourceText, sourceType };
  }, [language, scenarioMode, sourceText, sourceType]);

  useEffect(() => () => {
    actionRunSeqRef.current += 1;
  }, []);

  // Reset session ONLY when item / sourceText / sourceType changes (never on UI language switch).
  useEffect(() => {
    const isSelfReplacement = lastReplacedRef.current.itemId === item?.id
      && lastReplacedRef.current.text === sourceText;
    if (isSelfReplacement) {
      lastReplacedRef.current = { itemId: null, text: '' };
      return;
    }
    actionRunSeqRef.current += 1;
    const nextMode = detectContentType(sourceText, sourceType);
    setScenarioMode(nextMode);
    setActions(getAiActions({ mode: nextMode, sourceText, sourceType, language: languageRef.current }));
    setActiveActionId(null);
    setRunning(false);
    setSavingResult(false);
    setCopied(false);
    setReplacedSuccess(false);
    setSavedNewSuccess(false);
    setResultText('');
    setErrorText('');
    setResponseMeta({ model: '', itemId: null });
  }, [item?.id, sourceText, sourceType]);

  // Refresh localized preset labels on UI language change without discarding active session state.
  useEffect(() => {
    const { sourceText: currentText, sourceType: currentType } = sourceContextRef.current;
    setActions(getAiActions({
      mode: scenarioModeRef.current,
      sourceText: currentText,
      sourceType: currentType,
      language,
    }));
  }, [language]);

  const reloadActions = useCallback(
    (mode = scenarioMode) => {
      const list = getAiActions({ mode, sourceText, sourceType, language });
      setActions(list);
      return list;
    },
    [scenarioMode, sourceText, sourceType, language],
  );

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!replacedSuccess) return undefined;
    const timer = setTimeout(() => setReplacedSuccess(false), 1400);
    return () => clearTimeout(timer);
  }, [replacedSuccess]);

  useEffect(() => {
    if (!savedNewSuccess) return undefined;
    const timer = setTimeout(() => setSavedNewSuccess(false), 1400);
    return () => clearTimeout(timer);
  }, [savedNewSuccess]);

  const activeAction = useMemo(
    () => actions.find((a) => a.id === activeActionId) || actions[0] || null,
    [actions, activeActionId],
  );

  const handleExecuteAction = useCallback(
    async (action) => {
      if (!sourceText.trim()) {
        setErrorText(t('aiAssistant.noInput'));
        return;
      }
      if (running || savingResult) return;

      const runSeq = ++actionRunSeqRef.current;
      const targetItemId = item?.id ?? null;
      setActiveActionId(action.id);
      setRunning(true);
      setErrorText('');
      setResultText('');
      setResponseMeta({ model: '', itemId: targetItemId });

      try {
        const response = await runCustomAiAction({
          content: sourceText.trim(),
          prompt: action.prompt.trim(),
        });
        if (!mountedRef.current || runSeq !== actionRunSeqRef.current) return;

        setResultText(response?.output || '');
        setResponseMeta({
          model: response?.model || '',
          itemId: targetItemId,
        });

        requestAnimationFrame(() => {
          resultCardRef.current?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
          });
        });
      } catch (error) {
        if (!mountedRef.current || runSeq !== actionRunSeqRef.current) return;
        const msg =
          typeof error === 'string'
            ? error
            : error?.message || t('aiAssistant.errorUnknown');
        setErrorText(msg);
      } finally {
        if (mountedRef.current && runSeq === actionRunSeqRef.current) {
          setRunning(false);
        }
      }
    },
    [item?.id, mountedRef, sourceText, running, savingResult, t],
  );

  const handleCopyResult = useCallback(async () => {
    if (!resultText.trim()) return;
    const ok = await handleCopyPlainText(resultText, 'preview');
    if (!mountedRef.current) return;
    if (ok === false) {
      setErrorText(t('item.copyFailed'));
      return;
    }
    setCopied(true);
    onFeedback?.(t('aiAssistant.copied'));
  }, [handleCopyPlainText, mountedRef, onFeedback, resultText, t]);

  const currentItemId = item?.id ?? null;
  const effectiveItemType = item?.type_ || sourceType;
  const canReplaceOriginal = Boolean(currentItemId) && effectiveItemType !== 'image' && effectiveItemType !== 'file';

  const handleReplaceOriginal = useCallback(async () => {
    if (!resultText.trim() || !canReplaceOriginal || !currentItemId || savingResult || running) return;
    const startSeq = actionRunSeqRef.current;
    const startLockEpoch = useAppStore.getState().lockEpoch;
    const targetItemId = currentItemId;
    setSavingResult(true);
    setErrorText('');
    try {
      if (resultText !== sourceText) {
        lastReplacedRef.current = { itemId: targetItemId, text: resultText };
      }
      const ok = await updateItemContent(targetItemId, resultText);
      const latestStore = useAppStore.getState();
      if (
        !mountedRef.current
        || startSeq !== actionRunSeqRef.current
        || latestStore.lockEpoch !== startLockEpoch
      ) {
        return;
      }
      if (!ok) {
        lastReplacedRef.current = { itemId: null, text: '' };
        setErrorText(t('error.saveFailed', { error: `Item not found: ${targetItemId}` }));
        return;
      }
      const refreshed = latestStore.itemsById?.get(targetItemId) || latestStore.previewItem;
      if (refreshed?.id === targetItemId) {
        onItemUpdated?.(refreshed);
      }
      setReplacedSuccess(true);
      onFeedback?.(t('aiAssistant.replaceSuccess'));
    } catch (err) {
      lastReplacedRef.current = { itemId: null, text: '' };
      if (!mountedRef.current || startSeq !== actionRunSeqRef.current) return;
      setErrorText(String(err));
    } finally {
      if (mountedRef.current && startSeq === actionRunSeqRef.current) {
        setSavingResult(false);
      }
    }
  }, [canReplaceOriginal, currentItemId, mountedRef, onFeedback, onItemUpdated, resultText, running, savingResult, sourceText, t, updateItemContent]);

  const handleSaveAsNew = useCallback(async () => {
    if (!resultText.trim() || savingResult || running) return;
    const startSeq = actionRunSeqRef.current;
    const startLockEpoch = useAppStore.getState().lockEpoch;
    setSavingResult(true);
    setErrorText('');
    try {
      await invoke('add_clipboard_item_manual', {
        contentType: 'text',
        content: resultText,
        source: 'AI',
        autoFavorite: false,
        dedupeByHash: true,
      });
      const latestStore = useAppStore.getState();
      if (latestStore.lockEpoch !== startLockEpoch || (latestStore.isLocked && latestStore.hasPassword)) {
        return;
      }
      await latestStore.loadItems();
      if (!mountedRef.current || startSeq !== actionRunSeqRef.current) return;
      setSavedNewSuccess(true);
      onFeedback?.(t('aiAssistant.saveAsNewSuccess'));
    } catch (err) {
      if (!mountedRef.current || startSeq !== actionRunSeqRef.current) return;
      setErrorText(String(err));
    } finally {
      if (mountedRef.current && startSeq === actionRunSeqRef.current) {
        setSavingResult(false);
      }
    }
  }, [mountedRef, onFeedback, resultText, running, savingResult, t]);

  const handleToggleScenarioMode = useCallback(() => {
    if (running || savingResult) return;
    const nextMode = scenarioMode === 'code_log' ? 'text' : 'code_log';
    setScenarioMode(nextMode);
    const list = getAiActions({ mode: nextMode, sourceText, sourceType, language });
    setActions(list);
    setActiveActionId(list[0]?.id || null);
    onFeedback?.(
      nextMode === 'code_log'
        ? t('aiAssistant.scenarioSwitchedCode', '已切换为代码/排错动作')
        : t('aiAssistant.scenarioSwitchedText', '已切换为通用文本动作'),
    );
  }, [language, onFeedback, running, savingResult, scenarioMode, sourceText, sourceType, t]);

  const handleResetAll = useCallback(() => {
    if (running || savingResult) return;
    try {
      const defaultList = resetAllAiActions(scenarioMode, language);
      setActions(defaultList);
      setActiveActionId(defaultList[0]?.id || null);
      onFeedback?.(t('aiAssistant.resetAllActions'));
    } catch (error) {
      console.error('[AIAssistantWorkspace] resetAllAiActions failed:', error);
      setErrorText(t('aiAssistant.storageSaveFailed'));
    }
  }, [language, onFeedback, running, savingResult, scenarioMode, t]);

  return {
    scenarioMode,
    actions,
    activeActionId,
    setActiveActionId,
    activeAction,
    resultText,
    running,
    errorText,
    copied,
    savingResult,
    replacedSuccess,
    savedNewSuccess,
    responseMeta,
    canReplaceOriginal,
    resultCardRef,
    reloadActions,
    handleExecuteAction,
    handleCopyResult,
    handleReplaceOriginal,
    handleSaveAsNew,
    handleToggleScenarioMode,
    handleResetAll,
  };
}

export default useAiWorkspaceSession;
