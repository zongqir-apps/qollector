import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafeMarkdownImageSrc,
  registerMarkdownPurifyHooks,
  renderMarkdownToHtml,
} from '../src/utils/markdownRenderer.js';

test('isSafeMarkdownImageSrc allows inline raster data URIs and blob URLs only', () => {
  assert.equal(isSafeMarkdownImageSrc('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isSafeMarkdownImageSrc('data:image/webp;base64,UklGRh4='), true);
  assert.equal(isSafeMarkdownImageSrc('blob:http://localhost/abc-123'), true);

  assert.equal(isSafeMarkdownImageSrc('https://tracker.example.com/pixel.png'), false);
  assert.equal(isSafeMarkdownImageSrc('http://127.0.0.1:8080/beacon.gif'), false);
  assert.equal(isSafeMarkdownImageSrc('//tracker.example.com/pixel.png'), false);
  assert.equal(isSafeMarkdownImageSrc('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isSafeMarkdownImageSrc('javascript:alert(1)'), false);
  assert.equal(isSafeMarkdownImageSrc('file:///etc/passwd'), false);
});

test('renderMarkdownToHtml blocks remote Markdown images from rendering <img> tags', () => {
  const passthroughSanitizer = { sanitize: (html) => html };
  const html = renderMarkdownToHtml('![tracking pixel](https://tracker.evil/px.png)', passthroughSanitizer);
  assert.equal(html.includes('<img'), false);
  assert.equal(html.includes('tracker.evil'), false);
  assert.equal(html.includes('data-blocked-image="true"'), true);

  const safeDataUrl = 'data:image/png;base64,iVBORw0KGgo=';
  const safeHtml = renderMarkdownToHtml(`![diagram](${safeDataUrl})`, passthroughSanitizer);
  assert.equal(safeHtml.includes(`<img src="${safeDataUrl}"`), true);

  // Fail closed when sanitizer is unavailable: raw HTML must be escaped into <pre>
  const failClosedHtml = renderMarkdownToHtml('<img src=x onerror=alert(1)>', null);
  assert.equal(failClosedHtml.startsWith('<pre class="markdown-error-fallback">'), true);
  assert.equal(failClosedHtml.includes('<img'), false);
  assert.equal(failClosedHtml.includes('&lt;img'), true);
});

test('registerMarkdownPurifyHooks strips unsafe raw HTML img src and hardens anchor rel', () => {
  const hooks = {};
  const mockPurify = {
    addHook(name, fn) {
      hooks[name] = fn;
    },
  };
  registerMarkdownPurifyHooks(mockPurify);

  const blockedAttr = { attrName: 'src', attrValue: 'https://evil.example/px.gif', keepAttr: true };
  hooks.uponSanitizeAttribute({ tagName: 'IMG' }, blockedAttr);
  assert.equal(blockedAttr.keepAttr, false);

  const allowedAttr = { attrName: 'src', attrValue: 'data:image/png;base64,AAAA', keepAttr: true };
  hooks.uponSanitizeAttribute({ tagName: 'IMG' }, allowedAttr);
  assert.equal(allowedAttr.keepAttr, true);

  let relValue = null;
  hooks.afterSanitizeAttributes({
    tagName: 'A',
    setAttribute(k, v) {
      if (k === 'rel') relValue = v;
    },
  });
  assert.equal(relValue, 'noopener noreferrer');
});
