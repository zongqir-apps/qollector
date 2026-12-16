import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  Cookie,
  FileJson,
  Key,
  Link2,
  Terminal,
} from 'lucide-react';
import useAppStore from '../../store/useAppStore';
import {
  parseCurl,
  formatAsCleanCurl,
} from '../../utils/curlParser';
import useIsMounted from '../hooks/useIsMounted';
import './CurlBox.css';

export default function CurlBox({ item, onFeedback }) {
  const { t } = useTranslation();
  const handleCopyPlainText = useAppStore((s) => s.handleCopyPlainText);
  const parsed = useMemo(() => parseCurl(item?.content), [item?.content]);

  const [copiedAction, setCopiedAction] = useState(null);
  const mountedRef = useIsMounted();
  const copyTimerRef = useRef(null);

  useEffect(() => () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const copyExtracted = useCallback(async (actionKey, text) => {
    const ok = await handleCopyPlainText(String(text ?? ''), 'preview');
    if (!mountedRef.current) return;
    if (ok === false) {
      onFeedback?.(t('item.copyFailed'));
      return;
    }
    setCopiedAction(actionKey);
    onFeedback?.(t(`curl.${actionKey}Success`));
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setCopiedAction(null);
      copyTimerRef.current = null;
    }, 1500);
  }, [handleCopyPlainText, mountedRef, onFeedback, t]);

  if (!parsed) return null;

  const methodColorClass = `method-${(parsed.method || 'GET').toLowerCase()}`;
  const bodyValue = parsed.formattedJsonBody || parsed.rawBody;

  return (
    <div
      className="curl-box"
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div className="curl-box-meta">
        <span className={`curl-method-badge ${methodColorClass}`}>
          {parsed.method || 'GET'}
        </span>
        <span className="curl-endpoint" title={parsed.url}>
          {parsed.pathname || '/'}
          {parsed.queryParams && parsed.queryParams.length > 0 && (
            <span className="curl-endpoint-query">
              ?{parsed.queryParams.map((q) => `${q.key}=${q.value}`).join('&')}
            </span>
          )}
        </span>
        {parsed.host && (
          <span className="curl-host" title={parsed.host}>
            {parsed.host}
          </span>
        )}
      </div>

      <div className="curl-quick-actions">
        <button
          type="button"
          className={`curl-action-btn ${copiedAction === 'copyUrl' ? 'is-copied' : ''}`}
          onClick={() => copyExtracted('copyUrl', parsed.url)}
          title={t('curl.copyUrl')}
        >
          {copiedAction === 'copyUrl' ? <Check size={13} /> : <Link2 size={13} />}
          <span>{t('curl.copyUrl')}</span>
        </button>

        {parsed.bearerToken && (
          <button
            type="button"
            className={`curl-action-btn ${copiedAction === 'copyToken' ? 'is-copied' : ''}`}
            onClick={() => copyExtracted('copyToken', parsed.bearerToken)}
            title={t('curl.copyToken')}
          >
            {copiedAction === 'copyToken' ? <Check size={13} /> : <Key size={13} />}
            <span>{t('curl.copyToken')}</span>
          </button>
        )}

        {parsed.cookie && (
          <button
            type="button"
            className={`curl-action-btn ${copiedAction === 'copyCookie' ? 'is-copied' : ''}`}
            onClick={() => copyExtracted('copyCookie', parsed.cookie)}
            title={t('curl.copyCookie')}
          >
            {copiedAction === 'copyCookie' ? <Check size={13} /> : <Cookie size={13} />}
            <span>{t('curl.copyCookie')}</span>
          </button>
        )}

        {bodyValue && (
          <button
            type="button"
            className={`curl-action-btn ${copiedAction === 'copyBody' ? 'is-copied' : ''}`}
            onClick={() => copyExtracted('copyBody', bodyValue)}
            title={t('curl.copyBody')}
          >
            {copiedAction === 'copyBody' ? <Check size={13} /> : <FileJson size={13} />}
            <span>{t('curl.copyBody')}</span>
          </button>
        )}

        <button
          type="button"
          className={`curl-action-btn ${copiedAction === 'formatCurl' ? 'is-copied' : ''}`}
          onClick={() => copyExtracted('formatCurl', formatAsCleanCurl(parsed))}
          title={t('curl.formatCurl')}
        >
          {copiedAction === 'formatCurl' ? <Check size={13} /> : <Terminal size={13} />}
          <span>{t('curl.formatCurl')}</span>
        </button>
      </div>
    </div>
  );
}
