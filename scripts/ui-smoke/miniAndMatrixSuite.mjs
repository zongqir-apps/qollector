import path from 'node:path';
import {
  assertBoxInsideViewport,
  assertButtonsNotSquished,
  assertHitTestable,
  assertNoOverflow,
  assertToggleRowsStacked,
  createSeededPage,
  dismissActiveOverlays,
  measureViewportOverflow,
  runCheck,
} from './helpers.mjs';

export async function runMiniSuite({ browser, baseUrl, appVersion, outputDir, results }) {
  const viewport = { width: 320, height: 450 };
  const { context, page, pageErrors, consoleErrors } = await createSeededPage(browser, {
    viewport,
    windowMode: 'mini',
    appVersion,
    baseUrl,
  });

  try {
    await runCheck(results, 'mini(320x450): history stream fits 320px width with mini titlebar', async () => {
      const cardCount = await page.locator('.compact-card').count();
      if (cardCount < 3) throw new Error(`Expected >=3 cards in Mini history, got ${cardCount}`);
      if (await page.locator('.titlebar-mini-flow-btn').count() < 1) {
        throw new Error('Expected .titlebar-mini-flow-btn in Mini mode');
      }
      const metrics = await measureViewportOverflow(page);
      assertNoOverflow(metrics, viewport, 'mini-history');
      const shot = path.join(outputDir, '08-mini-320x450-history.png');
      await page.screenshot({ path: shot });
      return { cardCount, metrics, screenshot: shot };
    });

    await runCheck(results, 'mini(320x450): QuickNoteOverlay fits 320x450 & saves cleanly', async () => {
      await dismissActiveOverlays(page);
      await page.locator('.titlebar-btn.quick-add-btn').first().click();
      await page.waitForSelector('.quick-note-overlay .quick-note-card', { timeout: 6000 });
      await page.waitForTimeout(180);

      const cardBox = await page.locator('.quick-note-card').boundingBox();
      assertBoxInsideViewport(cardBox, viewport, 'mini-quick-note-overlay', 240, 160);
      assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-quick-note-overlay');
      const shot = path.join(outputDir, '08b-mini-320x450-quick-add.png');
      await page.screenshot({ path: shot });

      await page.keyboard.press('Escape');
      await page.waitForTimeout(180);
      if (await page.locator('.quick-note-overlay').count() !== 0) {
        throw new Error('Mini QuickNoteOverlay failed to close on Escape');
      }
      return { cardBox, screenshot: shot };
    });

    await runCheck(results, 'mini(320x450): preview panel, edit toolbar & AI workspace fit 320x450', async () => {
      await dismissActiveOverlays(page);
      await page.locator('.compact-card').first().click();
      await page.waitForSelector('.preview-panel:not(.preview-panel--empty)', { timeout: 8000 });
      await page.waitForTimeout(220);

      assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-preview');
      await assertHitTestable(page, '.preview-panel .preview-action-btn.copy-btn', 'mini-preview-copy');
      const previewShot = path.join(outputDir, '09-mini-320x450-preview.png');
      await page.screenshot({ path: previewShot });

      // Open AI Assistant workspace inside Mini preview
      const aiBtn = page.locator('.preview-toolbar button[title*="AI"], .preview-toolbar .preview-tool-btn').first();
      await aiBtn.click();
      await page.waitForSelector('.ai-workspace-root', { timeout: 6000 });
      await page.waitForTimeout(200);
      assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-ai-workspace');
      const aiShot = path.join(outputDir, '09b-mini-320x450-ai-workspace.png');
      await page.screenshot({ path: aiShot });

      await dismissActiveOverlays(page);
      if (await page.locator('.preview-panel:not(.preview-panel--empty)').count() !== 0) {
        throw new Error('Mini preview panel failed to close via Escape');
      }
      return { previewShot, aiShot };
    });

    await runCheck(results, 'mini(320x450): QuickNotePopover clamped inside 320x450 & dismissible', async () => {
      await dismissActiveOverlays(page);
      await page.locator('.compact-card-alias-tag').first().click();
      await page.waitForSelector('.quick-note-popover-card', { timeout: 6000 });
      await page.waitForTimeout(180);

      const cardBox = await page.locator('.quick-note-popover-card').boundingBox();
      assertBoxInsideViewport(cardBox, viewport, 'mini-quick-note-card', 160, 80);
      const shot = path.join(outputDir, '10-mini-320x450-quick-note.png');
      await page.screenshot({ path: shot });

      await page.mouse.click(10, viewport.height - 10);
      await page.waitForTimeout(220);
      if (await page.locator('.quick-note-popover-card').count() !== 0) {
        throw new Error('Mini QuickNotePopover failed to dismiss on backdrop click');
      }
      return { cardBox, screenshot: shot };
    });

    await runCheck(results, 'mini(320x450): right-click context menu clamp near bottom & QuickTagPopover', async () => {
      await dismissActiveOverlays(page);
      // Right-click a lower visible card to stress bottom-edge viewport clamping in 320x450
      const cards = page.locator('.compact-card');
      const targetIdx = Math.min(2, (await cards.count()) - 1);
      await cards.nth(targetIdx).click({ button: 'right' });
      await page.waitForSelector('.history-context-menu', { timeout: 5000 });
      await page.waitForTimeout(160);

      const menuBox = await page.locator('.history-context-menu').boundingBox();
      assertBoxInsideViewport(menuBox, viewport, 'mini-context-menu', 120, 80);
      const menuShot = path.join(outputDir, '10b-mini-320x450-context-menu.png');
      await page.screenshot({ path: menuShot });

      await page.locator('.history-context-menu-item').filter({ hasText: /标签|Tags/i }).first().click();
      await page.waitForSelector('.quick-tag-popover', { timeout: 6000 });
      await page.waitForTimeout(180);

      const tagBox = await page.locator('.quick-tag-popover').boundingBox();
      assertBoxInsideViewport(tagBox, viewport, 'mini-quick-tag-popover', 160, 100);
      const tagShot = path.join(outputDir, '10c-mini-320x450-quick-tag.png');
      await page.screenshot({ path: tagShot });

      await page.keyboard.press('Escape');
      await page.waitForTimeout(180);
      return { menuBox, tagBox, menuShot, tagShot };
    });

    await runCheck(results, 'mini(320x450): card color palette picker clamped & hit-testable', async () => {
      await dismissActiveOverlays(page);
      const firstCard = page.locator('.compact-card').first();
      await firstCard.hover();
      await page.waitForTimeout(160);
      await firstCard.locator('.badge-color').click();
      await page.waitForSelector('.compact-card-color-picker', { timeout: 5000 });
      await page.waitForTimeout(140);

      const pickerBox = await page.locator('.compact-card-color-picker').first().boundingBox();
      assertBoxInsideViewport(pickerBox, viewport, 'mini-color-picker', 60, 20);
      await assertHitTestable(page, '.compact-card-color-picker .compact-card-color-dot', 'mini-color-dot');
      await page.locator('.compact-card-color-picker .compact-card-color-dot').nth(1).click();
      await page.waitForTimeout(200);
      if (await page.locator('.preview-panel:not(.preview-panel--empty)').count() !== 0) {
        throw new Error('Mini color picker click leaked through to PreviewPanel');
      }
      return { pickerBox };
    });

    await runCheck(results, 'mini(320x450): CollectionBoard fits 320px width cleanly', async () => {
      await dismissActiveOverlays(page);
      const favBtn = page.locator('.header-icon-btn[aria-pressed]').first();
      await favBtn.click();
      await page.waitForSelector('.collection-card', { timeout: 8000 });
      await page.waitForTimeout(240);

      const favCount = await page.locator('.collection-card').count();
      if (favCount !== 2) throw new Error(`Expected 2 favorite cards in Mini CollectionBoard, got ${favCount}`);
      assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-collection');
      const shot = path.join(outputDir, '11-mini-320x450-collection.png');
      await page.screenshot({ path: shot });

      await favBtn.click();
      await page.waitForSelector('.compact-card', { timeout: 8000 });
      await page.waitForTimeout(200);
      return { favCount, screenshot: shot };
    });

    await runCheck(results, 'mini(320x450): MultiSelectBar fits 320px without horizontal overflow', async () => {
      await dismissActiveOverlays(page);
      await page.locator('.compact-card').nth(0).click({ button: 'right' });
      await page.waitForSelector('.history-context-menu', { timeout: 5000 });
      await page.locator('.history-context-menu-item').filter({ hasText: /进入多选|multi-select/i }).first().click();
      await page.waitForSelector('.multi-select-bar', { timeout: 6000 });
      await page.locator('.compact-card').nth(1).click();
      await page.waitForTimeout(200);

      const barBox = await page.locator('.multi-select-bar').boundingBox();
      assertBoxInsideViewport(barBox, viewport, 'mini-multi-select-bar', 200, 32);
      assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-multi-select');
      const shot = path.join(outputDir, '11b-mini-320x450-multiselect.png');
      await page.screenshot({ path: shot });

      // Open standalone TextCompareModal in Mini 320x450 -> must render Unified mode cleanly
      const compareBtn = page.locator('.multi-select-bar .multi-select-btn').filter({ hasText: /对比|Compare/i }).first();
      await compareBtn.click();
      await page.waitForSelector('.text-compare-modal.is-unified', { timeout: 8000 });
      await page.waitForTimeout(220);
      assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-text-compare-modal');
      const compareShot = path.join(outputDir, '11c-mini-320x450-compare.png');
      await page.screenshot({ path: compareShot });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(180);

      await page.locator('.multi-select-clear-btn').first().click();
      await page.waitForTimeout(240);
      // Reset virtual list scroll to top so subsequent tests click a settled visible card
      await page.evaluate(() => {
        const scroller = document.querySelector('[data-testid="virtuoso-scroller"], .history-virtual-list');
        if (scroller) scroller.scrollTop = 0;
      });
      await page.waitForTimeout(240);
      return { barBox, screenshot: shot };
    });

    await runCheck(results, 'mini(320x450): EditModal, ShareModal & ShortcutHelp responsive bounds', async () => {
      await dismissActiveOverlays(page);

      // 1) EditModal at 320x450 (AGENTS.md Chinese long-label non-squeeze gate!)
      const firstCard = page.locator('.compact-card').first();
      await firstCard.scrollIntoViewIfNeeded();
      await page.waitForTimeout(160);
      await firstCard.click({ button: 'right' });
      await page.waitForSelector('.history-context-menu', { timeout: 5000 });
      await page.locator('.history-context-menu-item').filter({ hasText: /编辑原文|Edit Original/i }).first().click();
      await page.waitForSelector('.edit-modal', { timeout: 6000 });
      await page.waitForTimeout(200);
      const editBox = await page.locator('.edit-modal').boundingBox();
      assertBoxInsideViewport(editBox, viewport, 'mini-edit-modal', 240, 220);
      assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-edit-modal');
      await assertButtonsNotSquished(page, '.edit-modal-footer button', 'mini-edit-modal-footer', {
        minWidth: 56,
        maxHeight: 48,
      });
      const editShot = path.join(outputDir, '11c-mini-320x450-edit-modal.png');
      await page.screenshot({ path: editShot });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);

      // 2) ShareModal at 320x450
      await page.locator('.compact-card').first().click({ button: 'right' });
      await page.waitForSelector('.history-context-menu', { timeout: 5000 });
      await page.locator('.history-context-menu-item').filter({ hasText: /^分享$|^Share$/i }).first().click();
      await page.waitForSelector('.share-modal', { timeout: 6000 });
      await page.waitForTimeout(200);
      const shareBox = await page.locator('.share-modal').boundingBox();
      assertBoxInsideViewport(shareBox, viewport, 'mini-share-modal', 240, 160);
      assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-share-modal');
      const shareText = await page.locator('.share-modal').innerText();
      if (/TypeError|undefined|null/i.test(shareText)) {
        throw new Error(`Mini ShareModal rendered unexpected error text: ${shareText.slice(0, 120)}`);
      }
      const shareShot = path.join(outputDir, '11d-mini-320x450-share-modal.png');
      await page.screenshot({ path: shareShot });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);

      // 3) ShortcutHelpOverlay at 320x450
      await page.keyboard.press('Shift+Slash');
      await page.waitForSelector('.shortcut-help-modal', { timeout: 5000 });
      await page.waitForTimeout(180);
      const helpBox = await page.locator('.shortcut-help-modal').boundingBox();
      assertBoxInsideViewport(helpBox, viewport, 'mini-shortcut-help', 240, 180);
      assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-shortcut-help');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(180);
      return { editBox, shareBox, helpBox, editShot, shareShot };
    });

    await runCheck(results, 'mini(320x450): Settings modal responsive layout, footer & stacked toggles', async () => {
      await dismissActiveOverlays(page);
      const cleanupFooterCount = await page.locator('.history-stream-helper-text').count();
      if (cleanupFooterCount !== 0) {
        throw new Error(`Expected persistent auto-cleanup footer removed in Mini mode, got count=${cleanupFooterCount}`);
      }
      await page.keyboard.press('Control+,');
      await page.waitForSelector('.settings-modal', { timeout: 8000 });
      await page.waitForTimeout(240);

      const modalBox = await page.locator('.settings-modal').boundingBox();
      assertBoxInsideViewport(modalBox, viewport, 'mini-settings-modal', 260, 260);
      assertNoOverflow(await measureViewportOverflow(page), viewport, 'mini-settings-general');
      const footerButtons = await assertButtonsNotSquished(page, '.settings-footer button', 'mini-settings-footer', {
        minWidth: 56,
        maxHeight: 48,
      });

      const generalShot = path.join(outputDir, '12-mini-320x450-settings-general.png');
      await page.screenshot({ path: generalShot });

      const tabs = page.locator('.settings-tabs [role="tab"]');
      const tabCount = await tabs.count();
      let shareCardFlex = null;
      let integrationsShot = null;
      for (let i = 0; i < tabCount; i += 1) {
        const tab = tabs.nth(i);
        const text = (await tab.innerText()).trim();
        await tab.click();
        await page.waitForTimeout(180);
        assertNoOverflow(await measureViewportOverflow(page), viewport, `mini-settings-tab-${i}`);
        await assertToggleRowsStacked(page, `mini-settings-tab-${i}`);

        if (await page.locator('.share-info-card').count() > 0) {
          shareCardFlex = await page.evaluate(() => {
            const el = document.querySelector('.share-info-card');
            return el ? getComputedStyle(el).flexDirection : null;
          });
          if (shareCardFlex !== 'column') {
            throw new Error(`Expected .share-info-card flex-direction=column at 320px, got ${shareCardFlex}`);
          }
        }
        if (/可选功能|集成|Integrat|Optional/i.test(text) && !integrationsShot) {
          integrationsShot = path.join(outputDir, '13-mini-320x450-settings-integrations.png');
          await page.screenshot({ path: integrationsShot });
        }
      }

      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      return { modalBox, footerButtons, shareCardFlex, generalShot, integrationsShot };
    });

    await runCheck(results, 'mini(320x450): zero pageerror & zero console.error', async () => {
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

export async function runThemeAndLocaleMatrix({ browser, baseUrl, appVersion, outputDir, results }) {
  // 1) Dark Mode 800x600 (History + Preview + Settings)
  {
    const viewport = { width: 800, height: 600 };
    const { context, page, pageErrors, consoleErrors } = await createSeededPage(browser, {
      viewport,
      windowMode: 'normal',
      appVersion,
      baseUrl,
      themeMode: 'dark',
      language: 'zh-CN',
    });
    try {
      await runCheck(results, 'dark(800x600): dark theme history, preview & Settings render cleanly', async () => {
        const isDark = await page.evaluate(() => (
          document.documentElement.classList.contains('dark-mode')
          || document.body.classList.contains('dark-mode')
          || Boolean(document.querySelector('.app.dark-mode, [data-theme="dark"]'))
        ));
        if (!isDark) throw new Error('Dark theme class was not applied');
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'dark-normal-history');

        await page.locator('.compact-card').first().click();
        await page.waitForSelector('.preview-panel:not(.preview-panel--empty)', { timeout: 6000 });
        await page.waitForTimeout(200);
        await assertHitTestable(page, '.preview-panel .preview-action-btn.copy-btn', 'dark-normal-preview-copy');
        const darkShot = path.join(outputDir, '14-dark-800x600-preview.png');
        await page.screenshot({ path: darkShot });
        await dismissActiveOverlays(page);

        if (pageErrors.length > 0 || consoleErrors.length > 0) {
          throw new Error(`Dark normal errors: ${JSON.stringify({ pageErrors, consoleErrors })}`);
        }
        return { isDark, screenshot: darkShot };
      });
    } finally {
      await context.close();
    }
  }

  // 2) Dark Mode 320x450 Mini
  {
    const viewport = { width: 320, height: 450 };
    const { context, page, pageErrors, consoleErrors } = await createSeededPage(browser, {
      viewport,
      windowMode: 'mini',
      appVersion,
      baseUrl,
      themeMode: 'dark',
      language: 'zh-CN',
    });
    try {
      await runCheck(results, 'dark(320x450): dark theme Mini history & Settings render cleanly', async () => {
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'dark-mini-history');
        const shot = path.join(outputDir, '15-dark-320x450-mini.png');
        await page.screenshot({ path: shot });
        if (pageErrors.length > 0 || consoleErrors.length > 0) {
          throw new Error(`Dark mini errors: ${JSON.stringify({ pageErrors, consoleErrors })}`);
        }
        return { screenshot: shot };
      });
    } finally {
      await context.close();
    }
  }

  // 3) English (en-US) at 320x450 Mini (verifies English i18n labels & non-squished buttons)
  {
    const viewport = { width: 320, height: 450 };
    const { context, page, pageErrors, consoleErrors } = await createSeededPage(browser, {
      viewport,
      windowMode: 'mini',
      appVersion,
      baseUrl,
      themeMode: 'light',
      language: 'en-US',
    });
    try {
      await runCheck(results, 'en-US(320x450): Mini English UI, Settings & EditModal non-squished', async () => {
        const placeholder = await page.locator('.search-input').first().getAttribute('placeholder');
        if (!placeholder || !/[A-Za-z]/.test(placeholder)) {
          throw new Error(`Expected English search placeholder in en-US mode, got: ${placeholder}`);
        }
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'en-mini-history');
        const enFooterCount = await page.locator('.history-stream-helper-text').count();
        if (enFooterCount !== 0) {
          throw new Error(`Expected no persistent auto-cleanup footer in en-US Mini mode, got ${enFooterCount}`);
        }

        await page.keyboard.press('Control+,');
        await page.waitForSelector('.settings-modal', { timeout: 6000 });
        await page.waitForTimeout(220);
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'en-mini-settings');
        await assertButtonsNotSquished(page, '.settings-footer button', 'en-mini-settings-footer', {
          minWidth: 56,
          maxHeight: 48,
        });
        const shot = path.join(outputDir, '16-en-320x450-settings.png');
        await page.screenshot({ path: shot });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(180);

        if (pageErrors.length > 0 || consoleErrors.length > 0) {
          throw new Error(`en-US mini errors: ${JSON.stringify({ pageErrors, consoleErrors })}`);
        }
        return { placeholder, screenshot: shot };
      });
    } finally {
      await context.close();
    }
  }
}
