import { Marked } from 'marked';
import DOMPurify from 'dompurify';

const MARKDOWN_EXT_REGEX = /\.(?:md|markdown|mdown|mkdn)$/i;

// Circuit breaker limit: 80KB max to avoid UI freeze on monstrous clipboard text
export const MAX_MARKDOWN_RENDER_LENGTH = 80 * 1024;

// Only allow inline raster data URIs or local blob URLs for images in pasted Markdown.
// Blocking http:/https:/svg/file/asset prevents remote tracking pixels and SSRF/beacon leaks.
const SAFE_DATA_IMAGE_REGEX = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif);base64,[a-z0-9+/=\s]+$/i;

export function isSafeMarkdownImageSrc(src) {
  if (typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase().startsWith('blob:')) {
    return true;
  }
  return SAFE_DATA_IMAGE_REGEX.test(trimmed);
}

function escapeHtmlAttr(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const safeMarked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    image({ href, title, text }) {
      const altText = escapeHtmlAttr(text || title || 'image');
      if (!isSafeMarkdownImageSrc(href)) {
        return `<span class="markdown-blocked-image" data-blocked-image="true">[Image blocked: ${altText}]</span>`;
      }
      const safeHref = escapeHtmlAttr(href.trim());
      const titleAttr = title ? ` title="${escapeHtmlAttr(title)}"` : '';
      return `<img src="${safeHref}" alt="${altText}"${titleAttr} />`;
    },
  },
});

export function registerMarkdownPurifyHooks(purifyInstance) {
  if (!purifyInstance || typeof purifyInstance.addHook !== 'function') {
    return;
  }
  purifyInstance.addHook('uponSanitizeAttribute', (node, data) => {
    const tag = (node?.tagName || '').toUpperCase();
    const attr = (data?.attrName || '').toLowerCase();
    if (
      (tag === 'IMG' || tag === 'SOURCE' || tag === 'IMAGE')
      && (attr === 'src' || attr === 'xlink:href' || attr === 'href')
    ) {
      if (!isSafeMarkdownImageSrc(data.attrValue)) {
        data.keepAttr = false;
      }
    }
  });
  purifyInstance.addHook('afterSanitizeAttributes', (node) => {
    if ((node?.tagName || '').toUpperCase() === 'A') {
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
}

registerMarkdownPurifyHooks(DOMPurify);

const PURIFY_CONFIG = {
  USE_PROFILES: { html: true },
  ADD_ATTR: ['target', 'rel', 'data-blocked-image'],
  FORBID_TAGS: ['style', 'iframe', 'object', 'embed', 'form', 'input', 'audio', 'video', 'source', 'picture', 'link', 'meta'],
  FORBID_ATTR: ['style', 'srcset', 'poster', 'background', 'ping'],
};

/**
 * Checks whether a given file path or file name corresponds to a Markdown document.
 */
export function isMarkdownFile(filePathOrName) {
  if (typeof filePathOrName !== 'string' || !filePathOrName.trim()) {
    return false;
  }
  return MARKDOWN_EXT_REGEX.test(filePathOrName.trim());
}

/**
 * Checks whether text content is likely structured Markdown formatting.
 */
export function isLikelyMarkdown(text) {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length < 8 || trimmed.length > MAX_MARKDOWN_RENDER_LENGTH) {
    return false;
  }

  // Common Markdown patterns
  const headerPattern = /^#{2,6}\s+\S/m;
  const h1Pattern = /^#\s+\S/m;
  const tablePattern = /^\|[ \t\-:|]+\|[ \t\-:|]+\|$/m;
  const taskListPattern = /^\s*[-*]\s+\[[ xX]\]\s+\S/m;
  const blockquotePattern = /^>\s+\S/m;
  const listPattern = /^\s*[-*+]\s+\S/m;
  const numberedListPattern = /^\s*\d+\.\s+\S/m;
  const linkOrImagePattern = /!?\[[^\]\r\n]{1,80}\]\([^)\r\n]{1,200}\)/;
  const codeFencePattern = /^```[\w-]*\s*$/m;

  let score = 0;
  if (headerPattern.test(trimmed)) score += 2;
  else if (h1Pattern.test(trimmed)) score += 1;
  if (tablePattern.test(trimmed)) score += 3;
  if (taskListPattern.test(trimmed)) score += 3;
  if (codeFencePattern.test(trimmed)) score += 2;
  if (blockquotePattern.test(trimmed)) score += 1;
  if (listPattern.test(trimmed)) score += 1;
  if (numberedListPattern.test(trimmed)) score += 1;
  if (linkOrImagePattern.test(trimmed)) score += 2;

  return score >= 2;
}

/**
 * Renders Markdown source text into sanitized, safe HTML.
 * Includes performance length guards, XSS protection, and remote image tracking protection.
 */
export function renderMarkdownToHtml(markdownText, sanitizer = DOMPurify, options = {}) {
  if (typeof markdownText !== 'string' || !markdownText.trim()) {
    return '';
  }

  let textToParse = markdownText;
  let isTruncated = false;

  if (textToParse.length > MAX_MARKDOWN_RENDER_LENGTH) {
    textToParse = textToParse.slice(0, MAX_MARKDOWN_RENDER_LENGTH);
    isTruncated = true;
  }

  try {
    const rawHtml = /** @type {string} */ (safeMarked.parse(textToParse, { async: false }));
    const hasSanitizer = sanitizer && typeof sanitizer.sanitize === 'function';
    const truncatedNoticeHtml = isTruncated
      ? `<p class="markdown-truncated-notice"><em>${escapeHtmlAttr(
          options?.truncatedNotice || '(Markdown preview truncated for performance)',
        )}</em></p>`
      : '';
    if (!hasSanitizer) {
      // Fail closed: never return unsanitized HTML if DOMPurify is unavailable.
      return `<pre class="markdown-error-fallback">${escapeHtmlAttr(textToParse)}</pre>${truncatedNoticeHtml}`;
    }
    let sanitizedHtml = sanitizer.sanitize(rawHtml, PURIFY_CONFIG);

    if (truncatedNoticeHtml) {
      sanitizedHtml += truncatedNoticeHtml;
    }

    return sanitizedHtml;
  } catch (error) {
    console.error('Markdown rendering error:', error);
    // Always escape truncated fallback text as plain text so raw HTML is never rendered
    // and multi-MB payloads never freeze the DOM on error.
    const fallbackText = escapeHtmlAttr(textToParse);
    return `<pre class="markdown-error-fallback">${fallbackText}</pre>`;
  }
}
