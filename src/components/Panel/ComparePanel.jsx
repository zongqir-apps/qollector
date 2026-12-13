import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Copy,
  Eye,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  Star,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import useAppStore from '../../store/useAppStore';
import { hydrateItemsIfNeeded } from '../../store/modules/itemHydration';
import { getFileList, getFileName, getContentPreview, parseUrl } from '../../utils/formatters';
import { getImageThumbnail } from '../../utils/imageHelpers';
import useEscapeDismiss from '../hooks/useEscapeDismiss';
import useIsMounted from '../hooks/useIsMounted';
import useCompareItems from './hooks/useCompareItems';
import { buildDiffSegments, getComparableText } from './utils/compareDiff';
import CompareCandidateSelector from './CompareCandidateSelector';

const renderDiffSegments = (segments) => (
  <>
    <span>{segments.prefix}</span>
    {segments.changed && <mark className="compare-diff-mark">{segments.changed}</mark>}
    <span>{segments.suffix}</span>
  </>
);

function ComparePanel() {
  const { t } = useTranslation();
  const setCompareItemIds = useAppStore((s) => s.setCompareItemIds);
  const closeRightPanel = useAppStore((s) => s.closeRightPanel);
  const setPanelMode = useAppStore((s) => s.setPanelMode);
  const setHistoryStreamEnabled = useAppStore((s) => s.setHistoryStreamEnabled);
  const historyStreamEnabled = useAppStore((s) => s.historyStreamEnabled);
  const isMiniMode = useAppStore((s) => s.isMiniMode);
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const handleCopy = useAppStore((s) => s.handleCopy);
  const handleCopyPlainText = useAppStore((s) => s.handleCopyPlainText);

  const [diffOnlyMode, setDiffOnlyMode] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [openSelectorSide, setOpenSelectorSide] = useState(null);
  const feedbackTimerRef = useRef(null);
  const mountedRef = useIsMounted();
  const focusManagedRef = useRef(false);
  const historyVisibleBeforeFocusRef = useRef(true);

  const {
    candidateItems,
    leftItem,
    rightItem,
    canSwitchCandidate,
  } = useCompareItems();

  const leftComparableText = useMemo(() => getComparableText(leftItem), [leftItem]);
  const rightComparableText = useMemo(() => getComparableText(rightItem), [rightItem]);
  const isDiffTruncated = leftComparableText.length > 1600 || rightComparableText.length > 1600;
  const leftPreviewText = useMemo(() => getContentPreview(leftComparableText, 1600), [leftComparableText]);
  const rightPreviewText = useMemo(() => getContentPreview(rightComparableText, 1600), [rightComparableText]);
  const contentDiff = useMemo(() => buildDiffSegments(leftPreviewText, rightPreviewText), [leftPreviewText, rightPreviewText]);
  const canHighlightTextDiff = Boolean(
    leftItem
    && rightItem
    && leftItem.type_ === rightItem.type_
    && (leftItem.type_ === 'text' || leftItem.type_ === 'link'),
  );
  const isFocusCompareMode = !historyStreamEnabled;

  const showFeedback = useCallback((type, text) => {
    if (!mountedRef.current) return;
    setFeedback({ type, text });
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = setTimeout(() => {
      if (mountedRef.current) {
        setFeedback(null);
      }
      feedbackTimerRef.current = null;
    }, 1600);
  }, [mountedRef]);

  const restoreHistoryFocusIfManaged = useCallback(() => {
    if (!focusManagedRef.current) return;
    setHistoryStreamEnabled(historyVisibleBeforeFocusRef.current, { persist: false });
    focusManagedRef.current = false;
  }, [setHistoryStreamEnabled]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
      restoreHistoryFocusIfManaged();
    };
  }, [restoreHistoryFocusIfManaged]);

  // If items drop below 2 while in focus compare mode, restore the hidden left stream immediately.
  useEffect(() => {
    if ((!leftItem || !rightItem) && focusManagedRef.current) {
      restoreHistoryFocusIfManaged();
    }
  }, [leftItem, rightItem, restoreHistoryFocusIfManaged]);

  useEscapeDismiss(!openSelectorSide, closeRightPanel);

  const toggleFocusCompareMode = useCallback(() => {
    if (isMiniMode) return;
    if (historyStreamEnabled) {
      historyVisibleBeforeFocusRef.current = historyStreamEnabled;
      setHistoryStreamEnabled(false, { persist: false });
      focusManagedRef.current = true;
      showFeedback('success', t('panel.compareFocusOnFeedback'));
      return;
    }
    const nextVisible = focusManagedRef.current ? historyVisibleBeforeFocusRef.current : true;
    setHistoryStreamEnabled(nextVisible, { persist: false });
    focusManagedRef.current = false;
    showFeedback('success', t('panel.compareFocusOffFeedback'));
  }, [historyStreamEnabled, isMiniMode, setHistoryStreamEnabled, showFeedback, t]);

  const getDisplaySegments = useCallback((segments) => {
    if (!diffOnlyMode || !canHighlightTextDiff) return segments;
    const contextChars = 56;
    const prefix = segments.prefix.length > contextChars
      ? `...${segments.prefix.slice(-contextChars)}`
      : segments.prefix;
    const suffix = segments.suffix.length > contextChars
      ? `${segments.suffix.slice(0, contextChars)}...`
      : segments.suffix;
    return {
      prefix,
      changed: segments.changed,
      suffix,
    };
  }, [diffOnlyMode, canHighlightTextDiff]);

  const renderItemBody = (item, side) => {
    if (!item) return null;
    const rawSegments = side === 'left' ? contentDiff.left : contentDiff.right;
    const sideSegments = getDisplaySegments(rawSegments);

    if (item.type_ === 'image' && item.image_paths) {
      return (
        <div className="compare-item-image">
          <img src={getImageThumbnail(item.image_paths)} alt="" loading="lazy" />
        </div>
      );
    }

    if (item.type_ === 'file') {
      const files = getFileList(item.content);
      return (
        <div className="compare-item-files compare-content-fade">
          {files.slice(0, 8).map((filePath, idx) => (
            <div key={`${filePath}-${idx}`} className="compare-item-file">
              {getFileName(filePath)}
            </div>
          ))}
          {files.length > 8 && (
            <div className="compare-item-more">
              +{files.length - 8}
            </div>
          )}
        </div>
      );
    }

    if (item.type_ === 'link') {
      const parsed = parseUrl(item.content || '');
      return (
        <div className="compare-item-link">
          <div className="compare-item-link-domain">{parsed?.domain || item.content}</div>
          <div className="compare-item-link-path">{parsed?.path || ''}</div>
          <div className="compare-item-link-raw compare-content-fade">
            {canHighlightTextDiff ? renderDiffSegments(sideSegments) : (item.content || '')}
          </div>
        </div>
      );
    }

    return (
      <div className="compare-item-text compare-content-fade">
        {canHighlightTextDiff ? renderDiffSegments(sideSegments) : getContentPreview(item.content || '', 1600)}
      </div>
    );
  };

  const handleSelectComparedItem = useCallback((side, nextId) => {
    if (!leftItem || !rightItem || !nextId) return;
    const leftId = leftItem.id;
    const rightId = rightItem.id;
    if (side === 'left') {
      if (nextId === rightId) {
        setCompareItemIds([rightId, leftId]);
        setOpenSelectorSide(null);
        return;
      }
      if (nextId === leftId) {
        setOpenSelectorSide(null);
        return;
      }
      setCompareItemIds([nextId, rightId]);
      setOpenSelectorSide(null);
      return;
    }
    if (nextId === leftId) {
      setCompareItemIds([rightId, leftId]);
      setOpenSelectorSide(null);
      return;
    }
    if (nextId === rightId) {
      setOpenSelectorSide(null);
      return;
    }
    setCompareItemIds([leftId, nextId]);
    setOpenSelectorSide(null);
  }, [leftItem, rightItem, setCompareItemIds]);

  const handleFavoriteItem = useCallback(async (item, sideLabel) => {
    if (!item) return;
    if (item.is_favorite) {
      showFeedback('success', `${sideLabel}: ${t('item.favorited')}`);
      return;
    }
    const isNowFavorite = await toggleFavorite(item);
    if (mountedRef.current && isNowFavorite) {
      showFeedback('success', `${sideLabel}: ${t('item.favorited')}`);
    }
  }, [mountedRef, toggleFavorite, showFeedback, t]);

  const handleCopyItem = useCallback(async (item, sideLabel) => {
    if (!item) return;
    const copied = await handleCopy(item, 'compare');
    if (!mountedRef.current) return;
    if (copied) {
      showFeedback('success', t('panel.compareCopiedFeedback', { side: sideLabel }));
    } else {
      const reason = useAppStore.getState().lastCopyFailureReason;
      showFeedback(
        'warning',
        reason === 'skipped-internal'
          ? t('item.copySkippedQollectSource')
          : t('item.copyFailed'),
      );
    }
  }, [handleCopy, mountedRef, showFeedback, t]);

  const handleCopyBoth = useCallback(async () => {
    const hydrated = await hydrateItemsIfNeeded([leftItem, rightItem].filter(Boolean));
    if (!mountedRef.current) return;
    const merged = hydrated.map((item) => getComparableText(item)).filter(Boolean).join('\n\n');
    if (!merged) return;
    const ok = await handleCopyPlainText(merged, 'compare');
    if (!mountedRef.current) return;
    if (ok === false) {
      showFeedback('warning', t('item.copyFailed'));
      return;
    }
    showFeedback('success', t('panel.compareMergedCopiedFeedback'));
  }, [leftItem, rightItem, handleCopyPlainText, mountedRef, showFeedback, t]);

  if (!leftItem || !rightItem) {
    return (
      <div className="compare-panel">
        <div className="compare-panel-header">
          <button
            type="button"
            className="compare-back-btn"
            onClick={closeRightPanel}
            title={t('preview.backToList')}
            aria-label={t('preview.backToList')}
          >
            <span className="compare-back-icon" aria-hidden="true">
              <ArrowLeft size={13} />
            </span>
          </button>
        </div>
        <div className="compare-empty">
          {t('panel.compareNeedTwoItems')}
        </div>
      </div>
    );
  }

  return (
    <div className="compare-panel">
      <div className="compare-panel-header">
        <button
          type="button"
          className="compare-back-btn"
          onClick={closeRightPanel}
          title={t('preview.backToList')}
          aria-label={t('preview.backToList')}
        >
          <span className="compare-back-icon" aria-hidden="true">
            <ArrowLeft size={13} />
          </span>
        </button>
        <div className="compare-panel-title-wrap">
          <span className="compare-panel-title-dot" aria-hidden="true" />
          <div className="compare-panel-title">
            {t('panel.compareView')}
          </div>
        </div>
        <div className="compare-head-actions">
          {!isMiniMode && (
            <button
              type="button"
              className={`compare-head-btn ${isFocusCompareMode ? 'active' : ''}`}
              onClick={toggleFocusCompareMode}
              title={isFocusCompareMode ? t('panel.compareFocusOff') : t('panel.compareFocusOn')}
              aria-label={isFocusCompareMode ? t('panel.compareFocusOff') : t('panel.compareFocusOn')}
              aria-pressed={isFocusCompareMode}
            >
              {isFocusCompareMode ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
            </button>
          )}
          <button
            type="button"
            className={`compare-head-btn ${diffOnlyMode ? 'active' : ''}`}
            onClick={() => setDiffOnlyMode((prev) => !prev)}
            disabled={!canHighlightTextDiff}
            title={!canHighlightTextDiff ? t('panel.compareDiffOnlyUnavailable') : (diffOnlyMode ? t('panel.compareShowFull') : t('panel.compareShowDiffOnly'))}
            aria-label={!canHighlightTextDiff ? t('panel.compareDiffOnlyUnavailable') : (diffOnlyMode ? t('panel.compareShowFull') : t('panel.compareShowDiffOnly'))}
            aria-pressed={diffOnlyMode}
          >
            <Sparkles size={14} />
          </button>
          <button
            type="button"
            className="compare-head-btn"
            onClick={() => setCompareItemIds([rightItem.id, leftItem.id])}
            title={t('panel.compareSwap')}
            aria-label={t('panel.compareSwap')}
          >
            <ArrowRightLeft size={14} />
          </button>
        </div>
      </div>

      {canSwitchCandidate && (
        <CompareCandidateSelector
          t={t}
          candidateItems={candidateItems}
          leftItem={leftItem}
          rightItem={rightItem}
          openSelectorSide={openSelectorSide}
          onOpenSelectorSideChange={setOpenSelectorSide}
          onSelectComparedItem={handleSelectComparedItem}
        />
      )}

      {isDiffTruncated && (
        <div className="compare-truncation-notice" role="note">
          {t('panel.compareTruncatedHint')}
        </div>
      )}

      <div className="compare-grid">
        <section className="compare-item">
          <div className="compare-item-header">
            <div className="compare-item-label">A</div>
            <button
              type="button"
              className="preview-tool-btn secondary"
              onClick={() => setPanelMode('preview', leftItem)}
              title={t('panel.preview')}
            >
              <Eye size={14} />
              <span>{t('panel.preview')}</span>
            </button>
          </div>
          {renderItemBody(leftItem, 'left')}
        </section>

        <section className="compare-item">
          <div className="compare-item-header">
            <div className="compare-item-label">B</div>
            <button
              type="button"
              className="preview-tool-btn secondary"
              onClick={() => setPanelMode('preview', rightItem)}
              title={t('panel.preview')}
            >
              <Eye size={14} />
              <span>{t('panel.preview')}</span>
            </button>
          </div>
          {renderItemBody(rightItem, 'right')}
        </section>
      </div>

      <div className="compare-action-bar">
        <button
          type="button"
          className="compare-action-btn"
          onClick={() => handleFavoriteItem(leftItem, 'A')}
          title={t('panel.compareActionKeepA')}
        >
          <Star size={14} fill={leftItem?.is_favorite ? 'currentColor' : 'none'} />
          <span>{t('panel.compareActionKeepA')}</span>
        </button>
        <button
          type="button"
          className="compare-action-btn"
          onClick={() => handleFavoriteItem(rightItem, 'B')}
          title={t('panel.compareActionKeepB')}
        >
          <Star size={14} fill={rightItem?.is_favorite ? 'currentColor' : 'none'} />
          <span>{t('panel.compareActionKeepB')}</span>
        </button>
        <button
          type="button"
          className="compare-action-btn secondary"
          onClick={() => handleCopyItem(leftItem, 'A')}
          title={t('panel.compareActionCopyA')}
        >
          <Copy size={14} />
          <span>{t('panel.compareActionCopyA')}</span>
        </button>
        <button
          type="button"
          className="compare-action-btn secondary"
          onClick={() => handleCopyItem(rightItem, 'B')}
          title={t('panel.compareActionCopyB')}
        >
          <Copy size={14} />
          <span>{t('panel.compareActionCopyB')}</span>
        </button>
        <button
          type="button"
          className="compare-action-btn secondary"
          onClick={handleCopyBoth}
          title={t('panel.compareActionCopyBoth')}
        >
          <Copy size={14} />
          <span>{t('panel.compareActionCopyBoth')}</span>
        </button>
      </div>
      {feedback && (
        <div className={`compare-feedback ui-feedback ${feedback.type}`} role="status" aria-live="polite">
          {feedback.text}
        </div>
      )}
    </div>
  );
}

export default ComparePanel;
