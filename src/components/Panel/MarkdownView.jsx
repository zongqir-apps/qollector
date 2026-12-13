import { memo, useMemo, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from 'react-i18next';
import { renderMarkdownToHtml } from '../../utils/markdownRenderer';
import './MarkdownView.css';

function MarkdownView({
  content = '',
  className = '',
  onDoubleClick = undefined,
  onKeyDown = undefined,
  title = undefined,
  tabIndex = 0,
}) {
  const { t } = useTranslation();
  const truncatedNotice = t('transforms.markdownTruncated');
  const htmlContent = useMemo(
    () => renderMarkdownToHtml(content, undefined, { truncatedNotice }),
    [content, truncatedNotice],
  );

  const handleContainerClick = useCallback((event) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (!link) return;

    event.preventDefault();
    event.stopPropagation();

    const rawHref = link.getAttribute('href');
    if (!rawHref) return;

    // Strictly allow only explicit http/https URLs; never launch local/UNC paths or executables.
    try {
      const parsed = new URL(rawHref);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return;
      }
      invoke('open_url', { url: parsed.toString() }).catch((err) => {
        console.warn('[MarkdownView] failed to open URL:', err);
      });
    } catch {
      // Ignore relative / non-URL links
    }
  }, []);

  return (
    <div
      className={`markdown-rendered-view ${className}`.trim()}
      onClick={handleContainerClick}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      tabIndex={tabIndex}
      title={title}
      dangerouslySetInnerHTML={{ __html: htmlContent }}
    />
  );
}

export default memo(MarkdownView);
