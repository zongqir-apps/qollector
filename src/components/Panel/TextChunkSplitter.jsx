import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Layers, ChevronDown, ChevronUp, Copy, Check, ShieldCheck, Send, Loader2 } from 'lucide-react';
import { splitTextIntoChunks, DEFAULT_CHUNK_THRESHOLD } from '../../utils/textSplitter.js';

export function TextChunkSplitter({ text, onCopyChunk, showToast }) {
  const { t } = useTranslation();
  const [prevText, setPrevText] = useState(text);
  const [isExpanded, setIsExpanded] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState(null);
  const [activeChunkIndex, setActiveChunkIndex] = useState(1);
  const [isDispatching, setIsDispatching] = useState(false);
  const [dispatchStep, setDispatchStep] = useState(0);
  const mountedRef = useRef(true);
  const dispatchTokenRef = useRef(0);
  const copiedTimerRef = useRef(null);

  if (text !== prevText) {
    setPrevText(text);
    setIsDispatching(false);
    setDispatchStep(0);
    setActiveChunkIndex(1);
    setCopiedIndex(null);
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      dispatchTokenRef.current += 1;
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    // Cancel any in-flight sequential dispatch when source text switches.
    dispatchTokenRef.current += 1;
  }, [text]);

  const chunks = useMemo(() => {
    return splitTextIntoChunks(text, DEFAULT_CHUNK_THRESHOLD);
  }, [text]);

  if (!chunks || chunks.length <= 1) {
    return null;
  }

  const handleCopy = async (chunk, e) => {
    e?.stopPropagation();
    if (onCopyChunk) {
      const ok = await onCopyChunk(chunk.content);
      if (ok === false) {
        if (mountedRef.current && showToast) {
          showToast(t('item.copyFailed'));
        }
        return;
      }
    }
    if (!mountedRef.current) return;
    setCopiedIndex(chunk.index);
    // 复制完当前卷后，自动把下一个卷设为活跃就绪卷
    if (chunk.index < chunks.length) {
      setActiveChunkIndex(chunk.index + 1);
    }
    if (showToast) {
      showToast(t('item.chunkCopiedToast', { index: chunk.index, total: chunk.total, chars: chunk.charCount }));
    }
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setCopiedIndex(null);
    }, 2000);
  };

  const handleSequentialDispatch = async (e) => {
    e?.stopPropagation();
    if (isDispatching) return;
    const myToken = ++dispatchTokenRef.current;
    setIsDispatching(true);
    setDispatchStep(1);

    const sessionId = Math.random().toString(36).slice(2, 10);
    const total = chunks.length;

    if (showToast) {
      showToast(t('item.chunkDispatchStart', { total }));
    }

    try {
      for (let i = 0; i < total; i++) {
        if (!mountedRef.current || dispatchTokenRef.current !== myToken) return;
        const chunk = chunks[i];
        setDispatchStep(chunk.index);
        const frame = `---QOLLECT-CHUNK:v1:${sessionId}:${chunk.index}:${total}---\n${chunk.content}\n---QOLLECT-CHUNK-END---`;
        if (onCopyChunk) {
          const ok = await onCopyChunk(frame);
          if (ok === false) {
            if (mountedRef.current && dispatchTokenRef.current === myToken && showToast) {
              showToast(t('item.copyFailed'));
            }
            return;
          }
        }
        if (!mountedRef.current || dispatchTokenRef.current !== myToken) return;
        if (i < total - 1) {
          await new Promise((resolve) => setTimeout(resolve, 800));
        }
      }

      if (mountedRef.current && dispatchTokenRef.current === myToken && showToast) {
        showToast(t('item.chunkDispatchDone', { total }));
      }
    } catch (error) {
      console.error('[TextChunkSplitter] sequential dispatch failed:', error);
      if (mountedRef.current && dispatchTokenRef.current === myToken && showToast) {
        showToast(t('item.copyFailed'));
      }
    } finally {
      if (mountedRef.current && dispatchTokenRef.current === myToken) {
        setIsDispatching(false);
        setDispatchStep(0);
      }
    }
  };

  return (
    <div className="preview-chunk-splitter-card">
      <div className="preview-chunk-toggle-header">
        <button
          type="button"
          className="preview-chunk-toggle-trigger"
          onClick={() => setIsExpanded((prev) => !prev)}
          aria-expanded={isExpanded}
          title={t('item.chunkToggleTitle')}
        >
          <span className="preview-chunk-title-group">
            <Layers size={14} className="preview-chunk-icon" />
            <span className="preview-chunk-title-text">
              {t('item.chunkSplitBanner', { count: chunks.length, totalChars: text.length })}
            </span>
            <span className="preview-chunk-safe-tag">
              <ShieldCheck size={11} />
              <span>&le;4096</span>
            </span>
          </span>
        </button>
        <div className="preview-chunk-action-group">
          <button
            type="button"
            className={`preview-chunk-dispatch-btn ${isDispatching ? 'dispatching' : ''}`}
            onClick={handleSequentialDispatch}
            disabled={isDispatching}
            title={t('item.chunkDispatchTooltip')}
          >
            {isDispatching ? (
              <>
                <Loader2 size={12} className="preview-chunk-spinning" />
                <span>{t('item.chunkDispatching', { current: dispatchStep, total: chunks.length })}</span>
              </>
            ) : (
              <>
                <Send size={12} />
                <span>{t('item.chunkDispatchBtn', { count: chunks.length })}</span>
              </>
            )}
          </button>
          <button
            type="button"
            className="preview-chunk-toggle-btn"
            onClick={() => setIsExpanded((prev) => !prev)}
            aria-expanded={isExpanded}
            aria-label={t('item.chunkToggleTitle')}
            title={t('item.chunkToggleTitle')}
          >
            {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="preview-chunk-list">
          {chunks.map((chunk) => {
            const isCopied = copiedIndex === chunk.index;
            const isReadyNext = activeChunkIndex === chunk.index;
            return (
              <div
                key={chunk.index}
                className={`preview-chunk-item ${isReadyNext ? 'ready' : ''} ${isCopied ? 'copied' : ''}`}
              >
                <div className="preview-chunk-item-top">
                  <div className="preview-chunk-item-badges">
                    <span className="preview-chunk-pill-index">
                      {t('item.chunkPart', { index: chunk.index, total: chunk.total })}
                    </span>
                    <span className="preview-chunk-pill-meta">
                      {t('item.chunkLines', { start: chunk.startLine, end: chunk.endLine })} &middot; {t('item.chunkChars', { count: chunk.charCount })}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`preview-chunk-btn ${isCopied ? 'copied' : isReadyNext ? 'primary' : 'secondary'}`}
                    onClick={(e) => handleCopy(chunk, e)}
                  >
                    {isCopied ? <Check size={12} /> : <Copy size={12} />}
                    <span>{isCopied ? t('item.copied') : t('item.copyThisChunk')}</span>
                  </button>
                </div>
                <div className="preview-chunk-snippet">
                  <code>{chunk.preview}</code>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
