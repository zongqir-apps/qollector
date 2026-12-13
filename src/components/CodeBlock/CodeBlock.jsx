import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import useCodeHighlight from '../../hooks/useCodeHighlight';
import './CodeBlock.css';

const trimLeadingEmptyLines = (lines) => {
  let startIndex = 0;
  while (startIndex < lines.length && !String(lines[startIndex] || '').trim()) {
    startIndex += 1;
  }
  return startIndex > 0 ? lines.slice(startIndex) : lines;
};

function CodeBlock({ code, language, maxLines = 200, showLanguageBadge = true, compact = false }) {
  const { t } = useTranslation();
  const { isReady, highlightCode } = useCodeHighlight();

  const { truncatedCode, totalLines, shownLines } = useMemo(() => {
    if (!code) return { truncatedCode: '', totalLines: 0, shownLines: 0 };
    const rawLines = String(code).split('\n');
    const lines = compact ? trimLeadingEmptyLines(rawLines) : rawLines;
    const effectiveLines = lines.length > 0 ? lines : rawLines;
    const total = effectiveLines.length;
    const shown = Math.min(total, maxLines);
    return {
      truncatedCode: effectiveLines.slice(0, shown).join('\n'),
      totalLines: total,
      shownLines: shown,
    };
  }, [code, maxLines, compact]);

  const highlightedHtml = useMemo(() => {
    if (!isReady || !language || !truncatedCode) return null;
    return highlightCode(truncatedCode, language);
  }, [isReady, language, truncatedCode, highlightCode]);

  const isTruncated = totalLines > shownLines;

  return (
    <div className={`code-block ${compact ? 'compact' : ''}`}>
      {showLanguageBadge && language && (
        <span className="code-language-badge">{language}</span>
      )}
      <pre>
        {highlightedHtml ? (
          <code
            className={`hljs language-${language || 'plaintext'}`}
            dangerouslySetInnerHTML={{ __html: highlightedHtml }}
          />
        ) : (
          <code className={`hljs language-${language || 'plaintext'}`}>
            {truncatedCode}
          </code>
        )}
      </pre>
      {isTruncated && !compact && (
        <div className="code-truncate-notice">
          {t('code.truncated', { shown: shownLines, total: totalLines })}
        </div>
      )}
    </div>
  );
}

export default memo(CodeBlock);
