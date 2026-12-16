import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  Check,
  Columns2,
  Copy,
  Filter,
  GitCompareArrows,
  Rows2,
  X,
} from 'lucide-react';
import useAppStore from '../../store/useAppStore';
import {
  computeTextDiff,
  filterRowsForDiffOnly,
} from '../../utils/textDiff';
import { formatDate } from '../../utils/formatters';
import { getSourceApp } from '../../utils/tagHelpers';
import useIsMounted from '../hooks/useIsMounted';
import useModalLayer from '../hooks/useModalLayer';
import './TextCompareModal.css';

const SPLIT_MIN_WIDTH = 640;

function getFirstLineSummary(content, fallback) {
  const firstLine = String(content || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return fallback;
  return firstLine.length > 52 ? `${firstLine.slice(0, 52)}...` : firstLine;
}

function renderLineContent(text, segments, inlineToneClass) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return text === '' ? '\u00A0' : text;
  }
  return segments.map((seg, idx) => (
    seg.changed
      ? <mark key={idx} className={`text-compare-inline-mark ${inlineToneClass}`}>{seg.text}</mark>
      : <span key={idx}>{seg.text}</span>
  ));
}

function TextCompareModal({
  items,
  isMiniMode = false,
  onSwap,
  onClose,
}) {
  const { t } = useTranslation();
  const handleCopyPlainText = useAppStore((s) => s.handleCopyPlainText);
  const mountedRef = useIsMounted();
  const dialogRef = useRef(null);
  const bodyRef = useRef(null);
  const copyTimerRef = useRef(null);

  const leftItem = Array.isArray(items) ? items[0] : null;
  const rightItem = Array.isArray(items) ? items[1] : null;
  const pairKey = `${leftItem?.id || ''}|${rightItem?.id || ''}`;

  const [viewportWidth, setViewportWidth] = useState(() => (
    typeof window !== 'undefined' ? window.innerWidth : 800
  ));
  const [viewModePreference, setViewModePreference] = useState('split');
  const [diffOnly, setDiffOnly] = useState(false);
  const [hunkState, setHunkState] = useState({ pairKey: '', index: 0 });
  const [copiedSide, setCopiedSide] = useState(null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleResize = () => setViewportWidth(window.innerWidth || 800);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  useModalLayer({
    isOpen: Boolean(leftItem && rightItem),
    containerRef: dialogRef,
    onDismiss: () => onClose?.(),
    autoFocus: true,
    priority: 15,
  });

  const canUseSplit = !isMiniMode && viewportWidth >= SPLIT_MIN_WIDTH;
  const effectiveViewMode = canUseSplit ? viewModePreference : 'unified';

  const diff = useMemo(
    () => computeTextDiff(leftItem?.content || '', rightItem?.content || ''),
    [leftItem?.content, rightItem?.content],
  );

  const displayUnifiedRows = useMemo(
    () => (diffOnly ? filterRowsForDiffOnly(diff.unifiedRows, 2) : diff.unifiedRows),
    [diff.unifiedRows, diffOnly],
  );

  const displaySplitRows = useMemo(
    () => (diffOnly ? filterRowsForDiffOnly(diff.splitRows, 2) : diff.splitRows),
    [diff.splitRows, diffOnly],
  );

  const activeHunkIndex = diff.hunkCount === 0
    ? -1
    : (hunkState.pairKey === pairKey
      ? Math.min(hunkState.index, diff.hunkCount - 1)
      : 0);

  const scrollToHunk = useCallback((targetIndex) => {
    const container = bodyRef.current;
    if (!container || targetIndex < 0) return;
    const targetEl = container.querySelector(`[data-hunk-anchor="${targetIndex}"]`);
    if (targetEl && typeof targetEl.scrollIntoView === 'function') {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);

  const handleJumpHunk = useCallback((delta) => {
    if (diff.hunkCount === 0) return;
    const base = activeHunkIndex < 0 ? 0 : activeHunkIndex;
    const nextIndex = (base + delta + diff.hunkCount) % diff.hunkCount;
    setHunkState({ pairKey, index: nextIndex });
    requestAnimationFrame(() => scrollToHunk(nextIndex));
  }, [activeHunkIndex, diff.hunkCount, pairKey, scrollToHunk]);

  useEffect(() => {
    if (!leftItem || !rightItem || diff.hunkCount === 0) return undefined;
    const handleKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
      if (event.key === 'F7' || (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp'))) {
        event.preventDefault();
        const delta = (event.key === 'ArrowUp' || (event.key === 'F7' && event.shiftKey)) ? -1 : 1;
        handleJumpHunk(delta);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [diff.hunkCount, handleJumpHunk, leftItem, rightItem]);

  const handleCopySide = useCallback(async (side, item) => {
    if (!item?.content) return;
    const ok = await handleCopyPlainText(item.content, 'compare');
    if (!mountedRef.current || ok === false) return;
    setCopiedSide(side);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setCopiedSide(null);
      copyTimerRef.current = null;
    }, 1400);
  }, [handleCopyPlainText, mountedRef]);

  if (!leftItem || !rightItem) return null;

  const leftSource = getSourceApp(leftItem.metadata);
  const rightSource = getSourceApp(rightItem.metadata);
  const leftTime = leftItem.updated_at || leftItem.created_at ? formatDate(leftItem.updated_at || leftItem.created_at) : '';
  const rightTime = rightItem.updated_at || rightItem.created_at ? formatDate(rightItem.updated_at || rightItem.created_at) : '';
  const leftMeta = [leftSource, leftTime].filter(Boolean).join(' · ');
  const rightMeta = [rightSource, rightTime].filter(Boolean).join(' · ');

  return (
    <div
      className="text-compare-overlay"
      data-modal-overlay="true"
      onClick={() => onClose?.()}
    >
      <div
        ref={dialogRef}
        className={`text-compare-modal ${effectiveViewMode === 'split' ? 'is-split' : 'is-unified'}`}
        role="dialog"
        aria-modal="true"
        aria-label={t('compare.title')}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="text-compare-header">
          <div className="text-compare-title-group">
            <GitCompareArrows size={15} className="text-compare-title-icon" />
            <span className="text-compare-title">{t('compare.title')}</span>
            {diff.hasDiff ? (
              <div className="text-compare-stats" aria-live="polite">
                <span className="text-compare-stat-add">+{diff.addedLines}</span>
                <span className="text-compare-stat-remove">-{diff.removedLines}</span>
                <span className="text-compare-stat-hunks">
                  {t('compare.hunkCounter', {
                    current: activeHunkIndex + 1,
                    total: diff.hunkCount,
                  })}
                </span>
              </div>
            ) : (
              <span className="text-compare-identical-pill">{t('compare.identical')}</span>
            )}
          </div>

          <div className="text-compare-toolbar">
            <button
              type="button"
              className="text-compare-icon-btn"
              disabled={diff.hunkCount === 0}
              onClick={() => handleJumpHunk(-1)}
              title={t('compare.prevDiff')}
              aria-label={t('compare.prevDiff')}
            >
              <ArrowUp size={14} />
            </button>
            <button
              type="button"
              className="text-compare-icon-btn"
              disabled={diff.hunkCount === 0}
              onClick={() => handleJumpHunk(1)}
              title={t('compare.nextDiff')}
              aria-label={t('compare.nextDiff')}
            >
              <ArrowDown size={14} />
            </button>
            <button
              type="button"
              className={`text-compare-icon-btn ${diffOnly ? 'active' : ''}`}
              disabled={!diff.hasDiff}
              onClick={() => setDiffOnly((prev) => !prev)}
              title={diffOnly ? t('compare.showFull') : t('compare.diffOnly')}
              aria-label={diffOnly ? t('compare.showFull') : t('compare.diffOnly')}
              aria-pressed={diffOnly}
            >
              <Filter size={14} />
            </button>
            {canUseSplit && (
              <button
                type="button"
                className="text-compare-icon-btn"
                onClick={() => setViewModePreference((prev) => (prev === 'split' ? 'unified' : 'split'))}
                title={effectiveViewMode === 'split' ? t('compare.switchUnified') : t('compare.switchSplit')}
                aria-label={effectiveViewMode === 'split' ? t('compare.switchUnified') : t('compare.switchSplit')}
              >
                {effectiveViewMode === 'split' ? <Rows2 size={14} /> : <Columns2 size={14} />}
              </button>
            )}
            <button
              type="button"
              className="text-compare-icon-btn"
              onClick={() => onSwap?.()}
              title={t('compare.swap')}
              aria-label={t('compare.swap')}
            >
              <ArrowRightLeft size={14} />
            </button>
            <button
              type="button"
              className="text-compare-icon-btn close"
              onClick={() => onClose?.()}
              title={t('common.close')}
              aria-label={t('common.close')}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="text-compare-sides-bar">
          <div className="text-compare-side-card side-a">
            <span className="text-compare-side-badge side-a">A</span>
            <div className="text-compare-side-text">
              <span className="text-compare-side-summary" title={leftItem.content}>
                {getFirstLineSummary(leftItem.content, t('compare.emptyText'))}
              </span>
              {leftMeta && <span className="text-compare-side-meta">{leftMeta}</span>}
            </div>
            <button
              type="button"
              className={`text-compare-copy-btn ${copiedSide === 'left' ? 'is-copied' : ''}`}
              onClick={() => void handleCopySide('left', leftItem)}
              title={t('compare.copyA')}
              aria-label={t('compare.copyA')}
            >
              {copiedSide === 'left' ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>

          <div className="text-compare-side-card side-b">
            <span className="text-compare-side-badge side-b">B</span>
            <div className="text-compare-side-text">
              <span className="text-compare-side-summary" title={rightItem.content}>
                {getFirstLineSummary(rightItem.content, t('compare.emptyText'))}
              </span>
              {rightMeta && <span className="text-compare-side-meta">{rightMeta}</span>}
            </div>
            <button
              type="button"
              className={`text-compare-copy-btn ${copiedSide === 'right' ? 'is-copied' : ''}`}
              onClick={() => void handleCopySide('right', rightItem)}
              title={t('compare.copyB')}
              aria-label={t('compare.copyB')}
            >
              {copiedSide === 'right' ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>
        </div>

        {diff.truncated && (
          <div className="text-compare-truncated-banner" role="note">
            {t('compare.truncatedHint')}
          </div>
        )}

        <div ref={bodyRef} className="text-compare-body">
          {effectiveViewMode === 'unified' ? (
            <div className="text-compare-unified-list">
              {displayUnifiedRows.map((row, idx) => {
                if (row.kind === 'fold') {
                  return (
                    <button
                      key={row.id}
                      type="button"
                      className="text-compare-fold-row"
                      onClick={() => setDiffOnly(false)}
                    >
                      {t('compare.foldedLines', { count: row.hiddenCount })}
                    </button>
                  );
                }

                const prevRow = idx > 0 ? displayUnifiedRows[idx - 1] : null;
                const isHunkStart = row.hunkIndex >= 0 && prevRow?.hunkIndex !== row.hunkIndex;
                const isActiveHunk = row.hunkIndex >= 0 && row.hunkIndex === activeHunkIndex;
                const prefixChar = row.kind === 'add' ? '+' : row.kind === 'remove' ? '-' : ' ';
                const inlineClass = row.kind === 'add' ? 'is-add' : 'is-remove';

                return (
                  <div
                    key={`u-${idx}`}
                    data-hunk-anchor={isHunkStart ? row.hunkIndex : undefined}
                    className={`text-compare-line kind-${row.kind} ${isActiveHunk ? 'is-active-hunk' : ''}`}
                  >
                    <span className="text-compare-ln">{row.leftLineNo ?? ''}</span>
                    <span className="text-compare-ln">{row.rightLineNo ?? ''}</span>
                    <span className="text-compare-sign" aria-hidden="true">{prefixChar}</span>
                    <span className="text-compare-code">
                      {renderLineContent(row.text, row.segments, inlineClass)}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-compare-split-list">
              {displaySplitRows.map((row, idx) => {
                if (row.kind === 'fold') {
                  return (
                    <button
                      key={row.id}
                      type="button"
                      className="text-compare-fold-row"
                      onClick={() => setDiffOnly(false)}
                    >
                      {t('compare.foldedLines', { count: row.hiddenCount })}
                    </button>
                  );
                }

                const prevRow = idx > 0 ? displaySplitRows[idx - 1] : null;
                const isHunkStart = row.hunkIndex >= 0 && prevRow?.hunkIndex !== row.hunkIndex;
                const isActiveHunk = row.hunkIndex >= 0 && row.hunkIndex === activeHunkIndex;
                const leftKind = row.kind === 'equal' ? 'equal' : (row.left ? 'remove' : 'empty');
                const rightKind = row.kind === 'equal' ? 'equal' : (row.right ? 'add' : 'empty');

                return (
                  <div
                    key={`s-${idx}`}
                    data-hunk-anchor={isHunkStart ? row.hunkIndex : undefined}
                    className={`text-compare-split-row ${isActiveHunk ? 'is-active-hunk' : ''}`}
                  >
                    <div className={`text-compare-split-cell kind-${leftKind}`}>
                      <span className="text-compare-ln">{row.left?.lineNo ?? ''}</span>
                      <span className="text-compare-sign" aria-hidden="true">
                        {leftKind === 'remove' ? '-' : ' '}
                      </span>
                      <span className="text-compare-code">
                        {row.left ? renderLineContent(row.left.text, row.left.segments, 'is-remove') : '\u00A0'}
                      </span>
                    </div>
                    <div className={`text-compare-split-cell kind-${rightKind}`}>
                      <span className="text-compare-ln">{row.right?.lineNo ?? ''}</span>
                      <span className="text-compare-sign" aria-hidden="true">
                        {rightKind === 'add' ? '+' : ' '}
                      </span>
                      <span className="text-compare-code">
                        {row.right ? renderLineContent(row.right.text, row.right.segments, 'is-add') : '\u00A0'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default TextCompareModal;
