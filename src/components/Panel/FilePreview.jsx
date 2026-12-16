import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FolderOpen,
} from 'lucide-react';
import { getFileName } from '../../utils/formatters';
import {
  FileTypeIcon,
  getFileExtension,
  isFolderPath,
  preventActionDrag,
  stopActionPointerDown,
} from '../shared/cardRenderHelpers';
import useIsMounted from '../hooks/useIsMounted';
import './FilePreview.css';

const MAX_TEXT_PREVIEW_BYTES = 1024 * 1024;

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function getParentPath(filePath) {
  const normalized = String(filePath || '').trim().replace(/[\\/]+$/, '');
  if (!normalized) return '';
  const lastSlash = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  if (lastSlash <= 0) return '';
  return normalized.slice(0, lastSlash);
}

function FilePreviewItem({
  filePath,
  allowTextPeek = false,
  isMiniMode = false,
  onCopyPath,
  showToast,
}) {
  const { t } = useTranslation();
  const mountedRef = useIsMounted();
  const copyTimerRef = useRef(null);
  const requestKey = `${filePath}|${allowTextPeek ? '1' : '0'}`;

  const [previewState, setPreviewState] = useState({
    requestKey: null,
    data: null,
    error: false,
  });
  const [textPeekOverride, setTextPeekOverride] = useState({
    path: null,
    expanded: null,
  });
  const [copiedPath, setCopiedPath] = useState(false);

  useEffect(() => () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    invoke('preview_file', {
      filePath,
      includeTextPreview: allowTextPeek,
    })
      .then((result) => {
        if (!cancelled) {
          setPreviewState({ requestKey, data: result, error: false });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewState({ requestKey, data: null, error: true });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [filePath, allowTextPeek, requestKey]);

  const isLoaded = previewState.requestKey === requestKey;
  const data = isLoaded ? previewState.data : null;
  const hasError = isLoaded ? previewState.error : false;
  const isMissing = isLoaded && (hasError || data?.exists === false);
  const isReady = isLoaded && !isMissing && Boolean(data);

  const fileName = data?.file_name || getFileName(filePath);
  const parentDir = data?.parent_dir || getParentPath(filePath);
  const isDirectory = isReady ? Boolean(data.is_directory) : isFolderPath(filePath);
  const extension = (data?.extension || (isDirectory ? '' : getFileExtension(fileName))).toLowerCase();

  const handleOpenFile = useCallback(async () => {
    if (!isReady) return;
    try {
      await invoke('open_file_path', { path: filePath });
    } catch (openError) {
      console.error('Failed to open file:', openError);
      if (mountedRef.current) {
        showToast?.(String(openError), 2400);
      }
    }
  }, [filePath, isReady, mountedRef, showToast]);

  const handleRevealFile = useCallback(async () => {
    if (!isReady) return;
    try {
      await invoke('reveal_file_path', { path: filePath });
    } catch (revealError) {
      console.error('Failed to reveal file:', revealError);
      if (mountedRef.current) {
        showToast?.(String(revealError), 2400);
      }
    }
  }, [filePath, isReady, mountedRef, showToast]);

  const handleCopyFilePath = useCallback(async () => {
    try {
      const ok = onCopyPath
        ? await onCopyPath(filePath)
        : await invoke('copy_plain_text', { text: filePath });
      if (!mountedRef.current) return;
      if (ok === false) {
        showToast?.(t('item.copyFailed'), 1800);
        return;
      }
      setCopiedPath(true);
      showToast?.(t('filePreview.pathCopied'), 1400);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedPath(false);
        copyTimerRef.current = null;
      }, 1500);
    } catch (copyError) {
      console.error('Failed to copy file path:', copyError);
      if (mountedRef.current) {
        showToast?.(t('item.copyFailed'), 1800);
      }
    }
  }, [filePath, mountedRef, onCopyPath, showToast, t]);

  const isTextExpanded = textPeekOverride.path === filePath
    && typeof textPeekOverride.expanded === 'boolean'
    ? textPeekOverride.expanded
    : !isMiniMode;

  const canShowTextPeek = Boolean(allowTextPeek && isReady && data.is_text_file);
  const hasTextSnippet = canShowTextPeek && typeof data.text_content === 'string' && data.text_content.length > 0;
  const isEmptyTextFile = canShowTextPeek && data.text_content === '';
  const isOversizedTextFile = canShowTextPeek && data.text_content == null && (data.file_size || 0) > MAX_TEXT_PREVIEW_BYTES;

  const metaLabel = !isLoaded
    ? t('filePreview.loading')
    : isMissing
      ? t('filePreview.fileNotFound')
      : isDirectory
        ? t('filePreview.folderLabel')
        : formatFileSize(data.file_size || 0);

  return (
    <div className={`file-preview-item ${isMissing ? 'is-missing' : ''}`}>
      <div
        className="file-preview-row"
        onDoubleClick={(event) => {
          event.stopPropagation();
          if (isReady) {
            void handleOpenFile();
          }
        }}
        title={isReady ? t('item.doubleClickToOpen') : filePath}
      >
        <div className="file-preview-icon">
          {isMissing ? (
            <AlertCircle size={15} className="file-preview-icon-missing" />
          ) : (
            <FileTypeIcon extension={extension} isDirectory={isDirectory} size={15} />
          )}
        </div>

        <div className="file-preview-info">
          <div className="file-preview-name-row">
            <span className="file-preview-name" title={fileName}>{fileName}</span>
            {!isDirectory && extension && !isMissing && (
              <span className="file-preview-ext">{extension}</span>
            )}
            <span className={`file-preview-meta ${isMissing ? 'is-missing' : ''}`}>
              {metaLabel}
            </span>
          </div>
          {parentDir && (
            <div className="file-preview-path" title={filePath}>
              {parentDir}
            </div>
          )}
        </div>

        <div
          className="file-preview-actions"
          onPointerDown={stopActionPointerDown}
          onMouseDown={stopActionPointerDown}
          onDragStart={preventActionDrag}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="file-preview-action-btn"
            disabled={!isReady}
            onClick={(event) => {
              event.stopPropagation();
              void handleOpenFile();
            }}
            title={t('item.openFile')}
            aria-label={t('item.openFile')}
          >
            <ExternalLink size={13} />
          </button>
          <button
            type="button"
            className="file-preview-action-btn"
            disabled={!isReady}
            onClick={(event) => {
              event.stopPropagation();
              void handleRevealFile();
            }}
            title={t('item.revealInFolder')}
            aria-label={t('item.revealInFolder')}
          >
            <FolderOpen size={13} />
          </button>
          <button
            type="button"
            className={`file-preview-action-btn ${copiedPath ? 'is-copied' : ''}`}
            onClick={(event) => {
              event.stopPropagation();
              void handleCopyFilePath();
            }}
            title={t('filePreview.copyPath')}
            aria-label={t('filePreview.copyPath')}
          >
            {copiedPath ? <Check size={13} /> : <Copy size={13} />}
          </button>
        </div>
      </div>

      {hasTextSnippet && (
        <div
          className={`file-preview-text-section ${isTextExpanded ? 'expanded' : 'collapsed'}`}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="file-preview-text-toggle"
            aria-expanded={isTextExpanded}
            onClick={(event) => {
              event.stopPropagation();
              setTextPeekOverride({ path: filePath, expanded: !isTextExpanded });
            }}
          >
            <span className="file-preview-text-toggle-label">
              {isTextExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>
                {isTextExpanded
                  ? t('filePreview.collapseTextPeek')
                  : t('filePreview.expandTextPeek')}
              </span>
            </span>
            {data.text_truncated && (
              <span className="file-preview-text-truncated">{t('filePreview.textTruncated')}</span>
            )}
          </button>
          {isTextExpanded && (
            <pre className="file-preview-text">{data.text_content}</pre>
          )}
        </div>
      )}

      {isEmptyTextFile && (
        <div className="file-preview-text-note">{t('filePreview.emptyFile')}</div>
      )}

      {isOversizedTextFile && (
        <div className="file-preview-text-note">{t('filePreview.fileTooLarge')}</div>
      )}
    </div>
  );
}

export default FilePreviewItem;
