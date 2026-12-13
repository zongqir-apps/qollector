import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { ArrowLeft, FileText, Music, Film, File, Folder, FolderOpen } from 'lucide-react';
import PdfPreview from './PdfPreview';
import MarkdownView from './MarkdownView';
import { isMarkdownFile } from '../../utils/markdownRenderer';
import { getFileName } from '../../utils/formatters';
import './FilePreview.css';

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function FilePreviewItem({ filePath }) {
  const { t } = useTranslation();
  const [prevFilePath, setPrevFilePath] = useState(filePath);
  const [currentPath, setCurrentPath] = useState(filePath);
  const [pathStack, setPathStack] = useState([]);
  const [previewState, setPreviewState] = useState({
    path: null,
    data: null,
    error: false,
  });
  const folderClickTimerRef = useRef(null);

  if (filePath !== prevFilePath) {
    setPrevFilePath(filePath);
    setCurrentPath(filePath);
    setPathStack([]);
  }

  const clearFolderClickTimer = useCallback(() => {
    if (!folderClickTimerRef.current) return;
    clearTimeout(folderClickTimerRef.current);
    folderClickTimerRef.current = null;
  }, []);

  useEffect(() => () => clearFolderClickTimer(), [clearFolderClickTimer]);

  useEffect(() => {
    clearFolderClickTimer();
  }, [filePath, clearFolderClickTimer]);

  useEffect(() => {
    let cancelled = false;

    invoke('preview_file', { filePath: currentPath })
      .then((result) => {
        if (!cancelled) {
          setPreviewState({ path: currentPath, data: result, error: false });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewState({ path: currentPath, data: null, error: true });
        }
      });

    return () => { cancelled = true; };
  }, [currentPath]);

  const data = previewState.path === currentPath ? previewState.data : null;
  const error = previewState.path === currentPath ? previewState.error : false;

  const handleOpenFile = useCallback(async (path) => {
    try {
      await invoke('open_file_path', { path });
    } catch (openError) {
      console.error('Failed to open file:', openError);
    }
  }, []);

  const handleEnterDirectory = useCallback((nextPath) => {
    if (!nextPath || nextPath === currentPath) return;
    setPathStack((prev) => [...prev, currentPath]);
    setCurrentPath(nextPath);
  }, [currentPath]);

  const handleNavigateBack = useCallback(() => {
    if (pathStack.length === 0) return;
    const previousPath = pathStack[pathStack.length - 1];
    setPathStack((prev) => prev.slice(0, -1));
    setCurrentPath(previousPath);
  }, [pathStack]);

  const handleDirectoryItemClick = useCallback((entry, clickDetail) => {
    if (!entry?.path) return;

    if (!entry.is_directory) {
      if (clickDetail > 1) return;
      handleOpenFile(entry.path);
      return;
    }

    if (clickDetail > 1) {
      clearFolderClickTimer();
      handleOpenFile(entry.path);
      return;
    }

    clearFolderClickTimer();
    folderClickTimerRef.current = window.setTimeout(() => {
      handleEnterDirectory(entry.path);
      folderClickTimerRef.current = null;
    }, 220);
  }, [clearFolderClickTimer, handleEnterDirectory, handleOpenFile]);

  const renderDirectoryNav = () => (
    <div className="directory-nav">
      <button
        type="button"
        className="directory-nav-back"
        onClick={handleNavigateBack}
        onDoubleClick={(event) => event.stopPropagation()}
        disabled={pathStack.length === 0}
        title={t('filePreview.back')}
      >
        <ArrowLeft size={14} />
        <span>{t('filePreview.back')}</span>
      </button>
      <div className="directory-nav-path" title={currentPath} aria-label={`${t('filePreview.pathLabel')}: ${currentPath}`}>
        <span className="directory-nav-path-value">{currentPath}</span>
      </div>
    </div>
  );

  const renderFileName = data?.file_name || getFileName(currentPath);
  const renderFileSize = data?.file_size || 0;

  if (error) {
    return (
      <div className="file-preview-item">
        <div className="file-preview-header">
          <FileText size={14} />
          <span className="file-name">{renderFileName}</span>
        </div>
        <div className="file-preview-body" onDoubleClick={(event) => event.stopPropagation()}>
          {pathStack.length > 0 && renderDirectoryNav()}
          <div className="file-preview-error">{t('filePreview.fileNotFound')}</div>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="file-preview-item">
        <div className="file-preview-header">
          <FileText size={14} />
          <span className="file-name">{renderFileName}</span>
        </div>
        <div className="file-preview-loading">{t('filePreview.loading')}</div>
      </div>
    );
  }

  const assetSrc = convertFileSrc(data.file_path);
  const typeIcon = {
    directory: <Folder size={14} />,
    image: <FileText size={14} />,
    text: <FileText size={14} />,
    audio: <Music size={14} />,
    video: <Film size={14} />,
    pdf: <FileText size={14} />,
    binary: <File size={14} />,
  }[data.preview_type] || <File size={14} />;

  const renderBody = () => {
    if (data.preview_type === 'directory' && data.directory_items) {
      return (
        <>
          {renderDirectoryNav()}

          {data.directory_items.length === 0 ? (
            <div className="directory-empty">
              <FolderOpen size={20} />
              <span>{t('filePreview.emptyDirectory')}</span>
            </div>
          ) : (
            <div className="directory-items" aria-label={t('filePreview.directoryItems')}>
              {data.directory_items.map((entry, idx) => (
                <div
                  key={`${entry.path}-${idx}`}
                  className={`directory-item ${entry.is_directory ? 'directory-item-folder' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={(event) => handleDirectoryItemClick(entry, event.detail)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      handleDirectoryItemClick(entry, 1);
                    }
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                  title={entry.is_directory ? `${entry.path} · ${t('filePreview.folderNavigationHint')}` : entry.path}
                >
                  <div className="directory-item-icon">
                    {entry.is_directory ? <Folder size={14} /> : <File size={14} />}
                  </div>
                  <div className="directory-item-name">{entry.name}</div>
                  {!entry.is_directory && (
                    <div className="directory-item-size">{formatFileSize(entry.size)}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      );
    }

    switch (data.preview_type) {
      case 'image':
        return <img src={assetSrc} alt={data.file_name} loading="lazy" />;

      case 'text':
        if (data.text_content == null) {
          return <div className="file-preview-error">{t('filePreview.fileTooLarge')}</div>;
        }
        if (data.text_content.length === 0) {
          return <div className="file-preview-text">{t('filePreview.emptyFile')}</div>;
        }
        if (isMarkdownFile(renderFileName)) {
          return (
            <div className="file-preview-markdown-wrapper">
              <MarkdownView content={data.text_content} />
              {data.text_truncated && (
                <div className="file-preview-text-truncated">{t('filePreview.textTruncated')}</div>
              )}
            </div>
          );
        }
        return (
          <>
            <div className="file-preview-text">{data.text_content}</div>
            {data.text_truncated && (
              <div className="file-preview-text-truncated">{t('filePreview.textTruncated')}</div>
            )}
          </>
        );

      case 'audio':
        return <audio controls preload="metadata" src={assetSrc} />;

      case 'video':
        return <video controls preload="metadata" src={assetSrc} />;

      case 'pdf':
        if (data.file_size > 50 * 1024 * 1024) {
          return <div className="file-preview-error">{t('filePreview.fileTooLarge')}</div>;
        }
        return <PdfPreview src={assetSrc} />;

      default:
        return (
          <div className="file-preview-binary">
            <File size={20} />
            <span>{data.file_name}</span>
          </div>
        );
    }
  };

  const headerMetaLabel = data.preview_type === 'directory'
    ? t('filePreview.itemCount', { count: data.directory_items?.length ?? 0 })
    : formatFileSize(renderFileSize);

  return (
    <div className="file-preview-item">
      <div className="file-preview-header">
        {typeIcon}
        <span className="file-name">{data.file_name}</span>
        <span className="file-size">{headerMetaLabel}</span>
      </div>
      <div
        className="file-preview-body"
        onDoubleClick={(event) => event.stopPropagation()}
      >
        {renderBody()}
      </div>
    </div>
  );
}

export default FilePreviewItem;
