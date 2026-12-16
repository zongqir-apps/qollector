import path from 'node:path';
import {
  assertBoxInsideViewport,
  assertHitTestable,
  assertNoOverflow,
  createSeededPage,
  dismissActiveOverlays,
  measureViewportOverflow,
  runCheck,
} from './helpers.mjs';

async function pushClipboardItem(page, itemSpec) {
  const pushed = await page.evaluate((spec) => window.__QOLLECT_MOCK_PUSH_CLIPBOARD__(spec), itemSpec);
  // Wait for clipboard-changed -> loadItems() -> Virtuoso top card render
  await page.waitForTimeout(350);
  await page.evaluate(() => {
    const scroller = document.querySelector('[data-testid="virtuoso-scroller"], .history-virtual-list');
    if (scroller) scroller.scrollTop = 0;
  });
  await page.waitForTimeout(160);
  return pushed;
}

async function getCopiedRecords(page) {
  return page.evaluate(() => [...(window.__QOLLECT_MOCK_COPIED__ || [])]);
}

async function openTopCardPreview(page) {
  await dismissActiveOverlays(page);
  const topCard = page.locator('.compact-card').first();
  await topCard.scrollIntoViewIfNeeded();
  await page.waitForTimeout(120);
  await topCard.click();
  await page.waitForSelector('.preview-panel:not(.preview-panel--empty)', { timeout: 8000 });
  await page.waitForTimeout(260);
}

export async function runContentTypesAndCopySuite({ browser, baseUrl, appVersion, outputDir, results }) {
  // ========== Normal Mode (800x600): Rich Content Types, Live Copy & Keyboard ==========
  {
    const viewport = { width: 800, height: 600 };
    const { context, page, pageErrors, consoleErrors } = await createSeededPage(browser, {
      viewport,
      windowMode: 'normal',
      appVersion,
      baseUrl,
    });

    try {
      await runCheck(results, 'content(800x600): live copy capture -> History live update -> double-click & header copy IPC', async () => {
        const beforeCopied = (await getCopiedRecords(page)).length;
        const pushed = await pushClipboardItem(page, {
          id: 'live_copy_text_1',
          type_: 'text',
          content: '实时剪贴板复制验证：自动入库并支持双击回写与预览复制',
          source_app: 'WeChat.exe',
        });

        const topText = (await page.locator('.compact-card').first().innerText()).trim();
        if (!topText.includes('实时剪贴板复制验证')) {
          throw new Error(`Live copied item did not appear at top of HistoryStream: ${topText.slice(0, 80)}`);
        }

        // Double-click copy directly from HistoryStream card
        await page.locator('.compact-card').first().dblclick();
        await page.waitForTimeout(280);
        const afterDblClick = await getCopiedRecords(page);
        if (!afterDblClick.slice(beforeCopied).some((entry) => entry.cmd === 'copy_item' && entry.id === pushed.id)) {
          throw new Error(`Double-click copy did not invoke copy_item for ${pushed.id}`);
        }

        // Single-click open Preview -> click header copy button
        await openTopCardPreview(page);
        await assertHitTestable(page, '.preview-panel .preview-action-btn.copy-btn', 'live-copy-preview-btn');
        const beforeHeaderCopy = (await getCopiedRecords(page)).length;
        await page.locator('.preview-panel .preview-action-btn.copy-btn').click();
        await page.waitForTimeout(220);
        const afterHeaderCopy = await getCopiedRecords(page);
        if (!afterHeaderCopy.slice(beforeHeaderCopy).some((entry) => entry.cmd === 'copy_item' && entry.id === pushed.id)) {
          throw new Error(`Preview header Copy did not invoke copy_item for ${pushed.id}`);
        }

        await dismissActiveOverlays(page);
        return { itemId: pushed.id, totalCopyCalls: afterHeaderCopy.length };
      });

      await runCheck(results, 'content(800x600): copied Image + OCR -> thumbnail, preview, OCR copy toast & Lightbox', async () => {
        await pushClipboardItem(page, {
          id: 'live_copy_image_1',
          type_: 'image',
          content: '',
          image_paths: JSON.stringify({
            thumbnail: '/mock/images/screenshot.png',
            original: '/mock/images/screenshot.png',
          }),
          ocr_text: 'Qollect OCR 识别文本：截图内容一键复制',
          source_app: 'SnippingTool.exe',
        });

        // Verify HistoryStream card thumbnail renders real loaded image
        const thumbLoaded = await page.evaluate(() => {
          const img = document.querySelector('.compact-card img');
          return Boolean(img && img.complete && img.naturalWidth > 0);
        });
        if (!thumbLoaded) throw new Error('Image card thumbnail failed to load');

        await openTopCardPreview(page);
        await page.waitForSelector('.preview-image-stage img', { timeout: 6000 });
        await page.waitForSelector('.preview-ocr-card', { timeout: 6000 });
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-image-ocr-preview');

        const previewImgLoaded = await page.evaluate(() => {
          const img = document.querySelector('.preview-image-stage img');
          return Boolean(img && img.complete && img.naturalWidth > 0);
        });
        if (!previewImgLoaded) throw new Error('Preview full image failed to load');

        // Click OCR copy button and assert hoisted .preview-action-toast is visible inside PreviewPanel
        const beforeCopy = (await getCopiedRecords(page)).length;
        await page.locator('.preview-ocr-copy-btn').click();
        await page.waitForSelector('.preview-action-toast', { timeout: 4000 });
        const toastBox = await page.locator('.preview-action-toast').boundingBox();
        assertBoxInsideViewport(toastBox, viewport, 'normal-ocr-copy-toast', 60, 20);

        const afterCopy = await getCopiedRecords(page);
        if (!afterCopy.slice(beforeCopy).some((e) => e.cmd === 'copy_plain_text' && String(e.text || '').includes('Qollect OCR'))) {
          throw new Error('OCR copy button did not copy recognized text');
        }

        const shot = path.join(outputDir, '17-normal-800x600-image-ocr-preview.png');
        await page.screenshot({ path: shot });

        // Double-click image stage to open Lightbox zoom, then Escape
        await page.locator('.preview-image-content').dblclick();
        await page.waitForTimeout(240);
        const lightboxCount = await page.locator('.image-lightbox, .lightbox-overlay, [class*="lightbox"]').count();
        if (lightboxCount > 0) {
          assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-image-lightbox');
          await page.keyboard.press('Escape');
          await page.waitForTimeout(180);
        }

        await dismissActiveOverlays(page);
        return { thumbLoaded, previewImgLoaded, toastBox, lightboxCount, screenshot: shot };
      });

      await runCheck(results, 'content(800x600): copied Pure Color (#2563EB) -> swatch preview & HEX/RGB/HSL copy', async () => {
        await pushClipboardItem(page, {
          id: 'live_copy_color_1',
          type_: 'text',
          content: '#2563EB',
          source_app: 'Figma.exe',
        });

        await openTopCardPreview(page);
        await page.waitForSelector('.preview-color-card, .preview-meta-color-swatch', { timeout: 6000 });
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-color-preview');

        // Expand secondary tools if collapsed, then click HEX format copy button
        let hexBtn = page.locator('.preview-toolbar .preview-tool-btn.color-format').first();
        if (!(await hexBtn.isVisible())) {
          const moreBtn = page.locator('.preview-toolbar .tool-more-btn').first();
          if (await moreBtn.count() > 0 && await moreBtn.isVisible()) {
            await moreBtn.click();
            await page.waitForTimeout(160);
          }
        }
        const beforeCopy = (await getCopiedRecords(page)).length;
        await hexBtn.click();
        await page.waitForTimeout(200);
        const afterCopy = await getCopiedRecords(page);
        if (!afterCopy.slice(beforeCopy).some((e) => e.cmd === 'copy_plain_text' && /#2563eb/i.test(String(e.text || '')))) {
          throw new Error('HEX toolbar copy button did not copy #2563EB');
        }
        // Regression guard: .preview-tool-btn.secondary.copied must keep green success bg (never overridden to white)
        const copiedBg = await page.evaluate(() => {
          const btn = document.querySelector('.preview-toolbar .preview-tool-btn.color-format.copied');
          return btn ? getComputedStyle(btn).backgroundColor : null;
        });
        if (!copiedBg || copiedBg === 'rgb(255, 255, 255)' || copiedBg === 'rgba(0, 0, 0, 0)') {
          throw new Error(`Copied HEX button lost green background: ${copiedBg}`);
        }

        const shot = path.join(outputDir, '18-normal-800x600-color-preview.png');
        await page.screenshot({ path: shot });
        await dismissActiveOverlays(page);
        return { screenshot: shot };
      });

      await runCheck(results, 'content(800x600): copied cURL -> distilled CurlBox (no runner/codegen, one-click Token copy)', async () => {
        await pushClipboardItem(page, {
          id: 'live_copy_curl_1',
          type_: 'text',
          content: 'curl -X POST "https://api.qollect.dev/v1/clips?mode=fast" -H "Authorization: Bearer smoke-tok" -H "Content-Type: application/json" -d \'{"ok":true,"count":3}\'',
          source_app: 'WindowsTerminal.exe',
        });

        await openTopCardPreview(page);
        await page.waitForSelector('.curl-box', { timeout: 8000 });
        await page.waitForTimeout(200);
        const curlSummary = await page.evaluate(() => ({
          methodText: document.querySelector('.curl-method-badge')?.textContent?.trim() || '',
          actionCount: document.querySelectorAll('.curl-action-btn').length,
          hasRunner: Boolean(document.querySelector('.curl-runner')),
          actionTexts: Array.from(document.querySelectorAll('.curl-action-btn')).map((b) => b.textContent?.trim()),
        }));
        if (
          curlSummary.methodText !== 'POST'
          || curlSummary.hasRunner
          || curlSummary.actionCount !== 4
          || curlSummary.actionTexts.some((t) => /Fetch|Python/i.test(t || ''))
        ) {
          throw new Error(`Unexpected distilled CurlBox state: ${JSON.stringify(curlSummary)}`);
        }
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-curl-preview');

        // Verify one-click Bearer Token extraction works cleanly
        const beforeCopied = (await getCopiedRecords(page)).length;
        await page.locator('.curl-action-btn').nth(1).click();
        await page.waitForTimeout(180);
        const afterCopied = await getCopiedRecords(page);
        const lastCopied = afterCopied[afterCopied.length - 1];
        if (afterCopied.length <= beforeCopied || lastCopied?.text !== 'smoke-tok') {
          throw new Error(`Expected Token extract to copy "smoke-tok", got: ${JSON.stringify(lastCopied)}`);
        }

        const shot = path.join(outputDir, '19-normal-800x600-curl-preview.png');
        await page.screenshot({ path: shot });
        await dismissActiveOverlays(page);
        return { curlSummary, screenshot: shot };
      });

      await runCheck(results, 'content(800x600): copied Markdown -> rendered MarkdownView heading & table', async () => {
        await pushClipboardItem(page, {
          id: 'live_copy_markdown_1',
          type_: 'text',
          content: '# Qollect 0.8.0 发布验收\n\n- 覆盖 800x600 与 320x450\n- 支持多类型文件预览\n\n| 模块 | 状态 |\n| --- | --- |\n| 预览引擎 | 通过 |\n| 收藏看板 | 通过 |',
          source_app: 'Obsidian.exe',
        });

        await openTopCardPreview(page);
        await page.waitForSelector('.markdown-rendered-view h1', { timeout: 6000 });
        const hasTable = await page.locator('.markdown-rendered-view table').count();
        if (hasTable < 1) throw new Error('Expected rendered Markdown table in preview');
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-markdown-preview');

        const shot = path.join(outputDir, '20-normal-800x600-markdown-preview.png');
        await page.screenshot({ path: shot });
        await dismissActiveOverlays(page);
        return { hasTable, screenshot: shot };
      });

      await runCheck(results, 'content(800x600): copied Folder -> lightweight FilePreview row (no directory explorer)', async () => {
        await pushClipboardItem(page, {
          id: 'live_copy_folder_1',
          type_: 'file',
          content: '/mock/folders/workspace',
          source_app: 'explorer.exe',
        });

        await openTopCardPreview(page);
        await page.waitForSelector('.file-preview-item .file-preview-row', { timeout: 6000 });
        await page.waitForTimeout(200);
        const folderSummary = await page.evaluate(() => ({
          name: document.querySelector('.file-preview-name')?.textContent?.trim() || '',
          hasDirListing: Boolean(document.querySelector('.directory-items')),
          actionCount: document.querySelectorAll('.file-preview-action-btn').length,
        }));
        if (folderSummary.name !== 'workspace' || folderSummary.hasDirListing || folderSummary.actionCount !== 3) {
          throw new Error(`Unexpected folder list preview: ${JSON.stringify(folderSummary)}`);
        }
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-folder-preview');

        const shot = path.join(outputDir, '21-normal-800x600-folder-preview.png');
        await page.screenshot({ path: shot });
        await dismissActiveOverlays(page);
        return { folderSummary, screenshot: shot };
      });

      await runCheck(results, 'content(800x600): copied PDF & Single Text File -> no PDF canvas, auto-expanded 4KB text peek', async () => {
        await pushClipboardItem(page, {
          id: 'live_copy_pdf_1',
          type_: 'file',
          content: '/mock/files/report.pdf',
          source_app: 'explorer.exe',
        });

        await openTopCardPreview(page);
        await page.waitForSelector('.file-preview-item .file-preview-row', { timeout: 6000 });
        await page.waitForTimeout(200);
        const pdfSummary = await page.evaluate(() => ({
          name: document.querySelector('.file-preview-name')?.textContent?.trim() || '',
          ext: document.querySelector('.file-preview-ext')?.textContent?.trim()?.toLowerCase() || '',
          hasCanvas: Boolean(document.querySelector('.file-preview-item canvas')),
          hasTextPeek: Boolean(document.querySelector('.file-preview-text')),
        }));
        if (pdfSummary.name !== 'report.pdf' || pdfSummary.ext !== 'pdf' || pdfSummary.hasCanvas || pdfSummary.hasTextPeek) {
          throw new Error(`Unexpected PDF file preview: ${JSON.stringify(pdfSummary)}`);
        }
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-pdf-preview');

        const shot = path.join(outputDir, '22-normal-800x600-pdf-preview.png');
        await page.screenshot({ path: shot });
        await dismissActiveOverlays(page);

        await pushClipboardItem(page, {
          id: 'live_copy_textfile_1',
          type_: 'file',
          content: '/mock/files/config.json',
          source_app: 'explorer.exe',
        });
        await openTopCardPreview(page);
        await page.waitForSelector('.file-preview-text', { timeout: 6000 });
        const textPeekSummary = await page.evaluate(() => ({
          text: document.querySelector('.file-preview-text')?.textContent || '',
          hasTruncatedBadge: Boolean(document.querySelector('.file-preview-text-truncated')),
        }));
        if (!textPeekSummary.text.includes('"qollect"') || !textPeekSummary.hasTruncatedBadge) {
          throw new Error(`Unexpected single text-file peek: ${JSON.stringify(textPeekSummary)}`);
        }
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-textfile-preview');
        await dismissActiveOverlays(page);
        return { pdfSummary, textPeekSummary, screenshot: shot };
      });

      await runCheck(results, 'content(800x600): copied Multi-File bundle -> uniform lightweight rows, no inline media/text dumps, missing badge', async () => {
        const multiFiles = [
          '/mock/files/README.md',
          '/mock/files/config.json',
          '/mock/files/photo.png',
          '/mock/files/demo.mp3',
          '/mock/files/clip.mp4',
          '/mock/files/archive.bin',
          '/mock/files/missing.txt',
        ].join('\n');

        await pushClipboardItem(page, {
          id: 'live_copy_multifile_1',
          type_: 'file',
          content: multiFiles,
          source_app: 'explorer.exe',
        });

        await openTopCardPreview(page);
        await page.waitForSelector('.file-preview-item', { timeout: 6000 });
        await page.waitForTimeout(300);

        const summary = await page.evaluate(() => ({
          itemCount: document.querySelectorAll('.file-preview-item').length,
          missingCount: document.querySelectorAll('.file-preview-item.is-missing').length,
          hasTextPeek: Boolean(document.querySelector('.file-preview-text')),
          hasImage: Boolean(document.querySelector('.file-preview-item img')),
          hasAudio: Boolean(document.querySelector('.file-preview-item audio')),
          hasVideo: Boolean(document.querySelector('.file-preview-item video')),
        }));
        if (
          summary.itemCount !== 7
          || summary.missingCount !== 1
          || summary.hasTextPeek
          || summary.hasImage
          || summary.hasAudio
          || summary.hasVideo
        ) {
          throw new Error(`Multi-file preview mismatch: ${JSON.stringify(summary)}`);
        }
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-multifile-preview');

        const shot = path.join(outputDir, '23-normal-800x600-multifile-preview.png');
        await page.screenshot({ path: shot });
        await dismissActiveOverlays(page);
        return { summary, screenshot: shot };
      });

      await runCheck(results, 'content(800x600): keyboard-first flow (/ search, ArrowDown, F2 QuickNote, T QuickTag)', async () => {
        await dismissActiveOverlays(page);
        // Click neutral area to ensure focus is outside inputs
        await page.locator('.compact-card').first().focus().catch(() => {});

        // "/" focuses search input
        await page.keyboard.press('/');
        await page.waitForTimeout(120);
        const searchFocused = await page.evaluate(() => (
          document.activeElement?.classList?.contains('search-input') || false
        ));
        if (!searchFocused) throw new Error('Pressing "/" did not focus .search-input');
        await page.keyboard.press('Escape');
        await page.waitForTimeout(140);
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        });

        // ArrowDown focuses card
        await page.keyboard.press('ArrowDown');
        await page.waitForTimeout(140);
        const focusedCards = await page.locator('.compact-card.keyboard-focused').count();
        if (focusedCards < 1) throw new Error('ArrowDown did not highlight .compact-card.keyboard-focused');

        // F2 opens QuickNotePopover on focused card
        await page.keyboard.press('F2');
        await page.waitForSelector('.quick-note-popover-card', { timeout: 5000 });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(200);
        if (await page.locator('.quick-note-popover-card').count() !== 0) {
          throw new Error('QuickNotePopover did not close on Escape');
        }

        // "t" opens QuickTagPopover on focused card
        await page.keyboard.press('t');
        try {
          await page.waitForSelector('.quick-tag-popover', { timeout: 5000 });
        } catch (err) {
          const diag = await page.evaluate(() => {
            const st = window.__QOLLECT_STORE__?.getState?.() || {};
            const ae = document.activeElement;
            return {
              focusedIndex: st.focusedIndex,
              panelMode: st.panelMode,
              historyTagShortcutEnabled: st.historyTagShortcutEnabled,
              activeEl: ae ? `${ae.tagName}.${String(ae.className || '')}` : 'null',
              modals: [...document.querySelectorAll('[data-modal-overlay], .popover-backdrop-catcher')].map((n) => n.className),
            };
          });
          throw new Error(`${err.message} | diag=${JSON.stringify(diag)}`);
        }
        await page.keyboard.press('Escape');
        await page.waitForTimeout(160);
        return { searchFocused, focusedCards };
      });

      await runCheck(results, 'content(800x600): zero pageerror & zero console.error across all rich types', async () => {
        if (pageErrors.length > 0 || consoleErrors.length > 0) {
          throw new Error(
            `Runtime errors: pageErrors=${JSON.stringify(pageErrors)}, consoleErrors=${JSON.stringify(consoleErrors)}`,
          );
        }
        return { pageErrors: 0, consoleErrors: 0 };
      });
    } finally {
      await context.close();
    }
  }

  // ========== Mini Mode (320x450): Rich Content Types, File Previews & Copy ==========
  {
    const viewport = { width: 320, height: 450 };
    const { context, page, pageErrors, consoleErrors } = await createSeededPage(browser, {
      viewport,
      windowMode: 'mini',
      appVersion,
      baseUrl,
    });

    try {
      await runCheck(results, 'content(320x450): Mini live copy Image + OCR preview & copy toast fit 320px', async () => {
        await pushClipboardItem(page, {
          id: 'mini_copy_image_1',
          type_: 'image',
          content: '',
          image_paths: JSON.stringify({
            thumbnail: '/mock/images/screenshot.png',
            original: '/mock/images/screenshot.png',
          }),
          ocr_text: 'Mini 模式截图 OCR 文本一键复制校验',
          source_app: 'SnippingTool.exe',
        });

        await openTopCardPreview(page);
        await page.waitForSelector('.preview-image-stage img', { timeout: 6000 });
        await page.waitForSelector('.preview-ocr-card', { timeout: 6000 });
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-image-ocr-preview');

        await page.locator('.preview-ocr-copy-btn').click();
        await page.waitForSelector('.preview-action-toast', { timeout: 4000 });
        const toastBox = await page.locator('.preview-action-toast').boundingBox();
        assertBoxInsideViewport(toastBox, viewport, 'mini-ocr-copy-toast', 60, 20);

        const shot = path.join(outputDir, '24-mini-320x450-image-ocr-preview.png');
        await page.screenshot({ path: shot });
        await dismissActiveOverlays(page);
        return { toastBox, screenshot: shot };
      });

      await runCheck(results, 'content(320x450): Mini cURL Box & Pure Color preview fit 320px without overflow', async () => {
        await pushClipboardItem(page, {
          id: 'mini_copy_curl_1',
          type_: 'text',
          content: 'curl -X POST "https://api.qollect.dev/v1/clips?mode=mini" -H "Authorization: Bearer tok" -d \'{"mini":true}\'',
          source_app: 'WindowsTerminal.exe',
        });

        await openTopCardPreview(page);
        await page.waitForSelector('.curl-box', { timeout: 8000 });
        await page.waitForTimeout(180);
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-curl-preview');
        const curlShot = path.join(outputDir, '25-mini-320x450-curl-preview.png');
        await page.screenshot({ path: curlShot });
        await dismissActiveOverlays(page);

        await pushClipboardItem(page, {
          id: 'mini_copy_color_1',
          type_: 'text',
          content: '#2563EB',
          source_app: 'Figma.exe',
        });
        await openTopCardPreview(page);
        await page.waitForSelector('.preview-color-card, .preview-meta-color-swatch', { timeout: 6000 });
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-color-preview');
        await dismissActiveOverlays(page);
        return { curlShot };
      });

      await runCheck(results, 'content(320x450): Mini Folder, single text peek (collapsed by default) & Multi-File bundle fit 320px', async () => {
        // 1) Folder lightweight row
        await pushClipboardItem(page, {
          id: 'mini_copy_folder_1',
          type_: 'file',
          content: '/mock/folders/workspace',
          source_app: 'explorer.exe',
        });
        await openTopCardPreview(page);
        await page.waitForSelector('.file-preview-item .file-preview-row', { timeout: 6000 });
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-folder-preview');
        const folderShot = path.join(outputDir, '26-mini-320x450-folder-preview.png');
        await page.screenshot({ path: folderShot });
        await dismissActiveOverlays(page);

        // 2) Single text file in Mini 320x450 -> collapsed by default, expandable on click
        await pushClipboardItem(page, {
          id: 'mini_copy_textfile_1',
          type_: 'file',
          content: '/mock/files/config.json',
          source_app: 'explorer.exe',
        });
        await openTopCardPreview(page);
        await page.waitForSelector('.file-preview-text-toggle', { timeout: 6000 });
        const collapsedBeforeClick = (await page.locator('.file-preview-text').count()) === 0;
        if (!collapsedBeforeClick) {
          throw new Error('Expected Mini single-text-file 4KB peek to be collapsed by default');
        }
        await page.locator('.file-preview-text-toggle').click();
        await page.waitForSelector('.file-preview-text', { timeout: 4000 });
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-textfile-preview');
        await dismissActiveOverlays(page);

        // 3) Multi-file bundle in Mini 320x450
        await pushClipboardItem(page, {
          id: 'mini_copy_multifile_1',
          type_: 'file',
          content: ['/mock/files/README.md', '/mock/files/config.json', '/mock/files/photo.png', '/mock/files/demo.mp3', '/mock/files/archive.bin'].join('\n'),
          source_app: 'explorer.exe',
        });
        await openTopCardPreview(page);
        await page.waitForSelector('.file-preview-item', { timeout: 6000 });
        await page.waitForTimeout(250);
        const fileCount = await page.locator('.file-preview-item').count();
        if (fileCount !== 5) throw new Error(`Expected 5 file preview items in Mini, got ${fileCount}`);
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-multifile-preview');
        const multiShot = path.join(outputDir, '27-mini-320x450-multifile-preview.png');
        await page.screenshot({ path: multiShot });
        await dismissActiveOverlays(page);
        return { fileCount, collapsedBeforeClick, folderShot, multiShot };
      });

      await runCheck(results, 'content(320x450): Mini double-click copy IPC, keyboard F2 & zero runtime errors', async () => {
        await dismissActiveOverlays(page);
        const before = (await getCopiedRecords(page)).length;
        await page.locator('.compact-card').first().dblclick();
        await page.waitForTimeout(260);
        const after = await getCopiedRecords(page);
        if (after.length <= before) {
          throw new Error('Mini double-click copy did not invoke copy_item IPC');
        }

        // Keyboard ArrowDown + F2 opens clamped QuickNotePopover in 320x450
        await page.keyboard.press('ArrowDown');
        await page.waitForTimeout(140);
        await page.keyboard.press('F2');
        await page.waitForSelector('.quick-note-popover-card', { timeout: 5000 });
        const noteBox = await page.locator('.quick-note-popover-card').boundingBox();
        assertBoxInsideViewport(noteBox, viewport, 'mini-f2-quick-note', 160, 80);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(160);

        if (pageErrors.length > 0 || consoleErrors.length > 0) {
          throw new Error(
            `Mini content runtime errors: pageErrors=${JSON.stringify(pageErrors)}, consoleErrors=${JSON.stringify(consoleErrors)}`,
          );
        }
        return { copyCallsDelta: after.length - before, noteBox };
      });
    } finally {
      await context.close();
    }
  }
}
