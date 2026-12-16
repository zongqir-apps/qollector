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

export async function runNormalSuite({ browser, baseUrl, appVersion, outputDir, results }) {
  const viewport = { width: 800, height: 600 };
  const { context, page, pageErrors, consoleErrors } = await createSeededPage(browser, {
    viewport,
    windowMode: 'normal',
    appVersion,
    baseUrl,
  });

  try {
    await runCheck(results, 'normal(800x600): history stream layout & zero overflow', async () => {
      const cardCount = await page.locator('.compact-card').count();
      if (cardCount < 4) throw new Error(`Expected >=4 history cards, got ${cardCount}`);
      const helperCount = await page.locator('.history-stream-helper-text').count();
      if (helperCount !== 0) throw new Error(`Expected persistent auto-cleanup footer removed in Normal mode, got ${helperCount}`);
      const metrics = await measureViewportOverflow(page);
      assertNoOverflow(metrics, viewport, 'normal-history');
      const shot = path.join(outputDir, '01-normal-800x600-history.png');
      await page.screenshot({ path: shot });
      return { cardCount, metrics, screenshot: shot };
    });

    await runCheck(results, 'normal(800x600): preview overlay hit-test, edit mode toolbar & Escape', async () => {
      await page.locator('.compact-card').first().click();
      await page.waitForSelector('.preview-panel:not(.preview-panel--empty)', { timeout: 8000 });
      await page.waitForTimeout(220);

      const metrics = await measureViewportOverflow(page);
      assertNoOverflow(metrics, viewport, 'normal-preview');
      const hitCheck = await assertHitTestable(
        page,
        '.preview-panel .preview-action-btn.copy-btn',
        'normal-preview-header-copy',
      );
      await assertHitTestable(
        page,
        '.preview-panel .preview-action-btn.delete-btn',
        'normal-preview-header-delete',
      );

      const previewShot = path.join(outputDir, '02-normal-800x600-preview.png');
      await page.screenshot({ path: previewShot });

      let editBtn = page.locator('.preview-toolbar .preview-tool-btn').filter({ hasText: /编辑|Edit/i }).first();
      if (!(await editBtn.isVisible())) {
        const moreBtn = page.locator('.preview-toolbar .tool-more-btn').first();
        if (await moreBtn.count() > 0 && await moreBtn.isVisible()) {
          await moreBtn.click();
          await page.waitForTimeout(160);
        }
      }
      if (!(await editBtn.isVisible())) {
        editBtn = page.locator('.preview-toolbar button[title*="编辑"], .preview-toolbar button[title*="Edit"]').first();
      }
      await editBtn.click();
      await page.waitForSelector('.preview-content-textarea, .preview-edit-textarea, textarea', { timeout: 6000 });
      await page.waitForTimeout(160);

      const toolbarState = await page.evaluate(() => ({
        isCompact: Boolean(document.querySelector('.preview-toolbar')?.classList.contains('compact')),
      }));
      if (toolbarState.isCompact) throw new Error('PreviewToolbar remained compact while editing');
      await assertButtonsNotSquished(page, '.preview-toolbar .preview-tool-btn', 'normal-preview-edit-toolbar', {
        minWidth: 28,
        maxHeight: 44,
      });

      const editShot = path.join(outputDir, '03-normal-800x600-preview-edit.png');
      await page.screenshot({ path: editShot });

      await page.locator('.preview-toolbar .preview-tool-btn').first().click();
      await page.waitForTimeout(160);
      await dismissActiveOverlays(page);
      return { hitCheck, previewShot, editShot };
    });

    await runCheck(results, 'normal(800x600): QuickNoteOverlay create & save note flow', async () => {
      await dismissActiveOverlays(page);
      await page.locator('.titlebar-btn.quick-add-btn').first().click();
      await page.waitForSelector('.quick-note-overlay .quick-note-card', { timeout: 6000 });
      await page.waitForTimeout(180);

      const cardBox = await page.locator('.quick-note-card').boundingBox();
      assertBoxInsideViewport(cardBox, viewport, 'normal-quick-note-overlay', 260, 180);
      await assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-quick-note-overlay');

      await page.locator('.quick-note-card-textarea').fill('Playwright 速记冒烟验证条目');
      const shot = path.join(outputDir, '03b-normal-800x600-quick-add.png');
      await page.screenshot({ path: shot });
      await page.locator('.quick-note-save-btn').click();
      await page.waitForTimeout(420);

      const overlayRemaining = await page.locator('.quick-note-overlay').count();
      if (overlayRemaining !== 0) throw new Error('QuickNoteOverlay stayed open after save');
      const topCardText = (await page.locator('.compact-card').first().innerText()).trim();
      if (!topCardText.includes('Playwright 速记冒烟验证条目')) {
        throw new Error(`Expected saved quick note at top of history, got: ${topCardText.slice(0, 80)}`);
      }
      return { topCardPreview: topCardText.slice(0, 60), cardBox, screenshot: shot };
    });

    await runCheck(results, 'normal(800x600): QuickNotePopover geometry & backdrop non-penetration', async () => {
      await dismissActiveOverlays(page);
      await page.locator('.compact-card-alias-tag').first().click();
      await page.waitForSelector('.quick-note-popover-card', { timeout: 6000 });
      await page.waitForTimeout(180);

      const cardBox = await page.locator('.quick-note-popover-card').boundingBox();
      const backdropBox = await page.locator('.quick-note-popover-portal.popover-backdrop-catcher').boundingBox();
      assertBoxInsideViewport(cardBox, viewport, 'normal-quick-note-card', 160, 80);
      if (!backdropBox || backdropBox.width < viewport.width - 10 || backdropBox.height < viewport.height - 10) {
        throw new Error(`Backdrop collapsed: ${JSON.stringify(backdropBox)}`);
      }

      const shot = path.join(outputDir, '04-normal-800x600-quick-note.png');
      await page.screenshot({ path: shot });

      const clickX = cardBox.x > 40 ? 15 : viewport.width - 15;
      await page.mouse.click(clickX, viewport.height - 20);
      await page.waitForTimeout(220);

      if (await page.locator('.quick-note-popover-card').count() !== 0) {
        throw new Error('QuickNotePopover failed to dismiss on backdrop click');
      }
      if (await page.locator('.preview-panel:not(.preview-panel--empty)').count() !== 0) {
        throw new Error('Backdrop click leaked through and opened PreviewPanel');
      }
      return { cardBox, backdropBox, screenshot: shot };
    });

    await runCheck(results, 'normal(800x600): card color palette picker hit-test & non-penetration', async () => {
      await dismissActiveOverlays(page);
      const firstCard = page.locator('.compact-card').first();
      await firstCard.hover();
      await page.waitForTimeout(160);
      await firstCard.locator('.badge-color').click();
      await page.waitForSelector('.compact-card-color-picker', { timeout: 5000 });
      await page.waitForTimeout(140);

      const pickerBox = await page.locator('.compact-card-color-picker').first().boundingBox();
      assertBoxInsideViewport(pickerBox, viewport, 'normal-color-picker', 60, 20);
      await assertHitTestable(page, '.compact-card-color-picker .compact-card-color-dot', 'normal-color-dot');

      // Click second swatch (non-default color) and verify preview did NOT accidentally open
      await page.locator('.compact-card-color-picker .compact-card-color-dot').nth(2).click();
      await page.waitForTimeout(220);
      if (await page.locator('.preview-panel:not(.preview-panel--empty)').count() !== 0) {
        throw new Error('Color swatch click leaked through and opened PreviewPanel');
      }
      return { pickerBox };
    });

    await runCheck(results, 'normal(800x600): right-click context menu clamp, non-penetration & QuickTagPopover', async () => {
      await dismissActiveOverlays(page);
      const targetCard = page.locator('.compact-card').nth(1);
      await targetCard.click({ button: 'right' });
      await page.waitForSelector('.history-context-menu', { timeout: 5000 });
      await page.waitForTimeout(160);

      const menuBox = await page.locator('.history-context-menu').boundingBox();
      assertBoxInsideViewport(menuBox, viewport, 'normal-context-menu', 120, 100);
      const menuShot = path.join(outputDir, '04b-normal-800x600-context-menu.png');
      await page.screenshot({ path: menuShot });

      // Open QuickTagPopover from context menu
      await page.locator('.history-context-menu-item').filter({ hasText: /标签|Tags/i }).first().click();
      await page.waitForSelector('.quick-tag-popover', { timeout: 6000 });
      await page.waitForTimeout(180);

      const tagBox = await page.locator('.quick-tag-popover').boundingBox();
      assertBoxInsideViewport(tagBox, viewport, 'normal-quick-tag-popover', 180, 120);
      await page.locator('.quick-tag-input').fill('冒烟标签');
      await page.locator('.quick-tag-add-btn').click();
      await page.waitForTimeout(160);
      await page.locator('.quick-tag-btn-confirm').click();
      await page.waitForTimeout(220);

      if (await page.locator('.quick-tag-popover').count() !== 0) {
        throw new Error('QuickTagPopover failed to close after confirm');
      }
      return { menuBox, tagBox, screenshot: menuShot };
    });

    await runCheck(results, 'normal(800x600): search input, type filter & tag dropdown filter', async () => {
      await dismissActiveOverlays(page);
      const searchInput = page.locator('.search-input').first();
      await searchInput.fill('空间记忆');
      await page.waitForTimeout(420);
      const searchCount = await page.locator('.compact-card').count();
      if (searchCount !== 1) throw new Error(`Expected 1 match for 空间记忆, got ${searchCount}`);
      await searchInput.fill('');
      await page.waitForTimeout(420);

      // Type filter: click Link type button (index 4 in all/text/image/file/link/code)
      const typeBtns = page.locator('.type-filter-group .type-filter-btn');
      const linkBtn = typeBtns.nth(4);
      await linkBtn.click();
      await page.waitForTimeout(320);
      const linkCount = await page.locator('.compact-card').count();
      if (linkCount !== 1) throw new Error(`Expected 1 link card, got ${linkCount}`);
      await typeBtns.first().click(); // back to All
      await page.waitForTimeout(320);

      // Tag filter dropdown opens within viewport
      const tagTrigger = page.locator('.tag-select-wrapper button').first();
      await tagTrigger.click();
      await page.waitForSelector('.tag-dropdown', { timeout: 5000 });
      await page.waitForTimeout(160);
      const dropdownBox = await page.locator('.tag-dropdown').boundingBox();
      assertBoxInsideViewport(dropdownBox, viewport, 'normal-tag-dropdown', 140, 80);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(160);
      return { searchCount, linkCount, dropdownBox };
    });

    await runCheck(results, 'normal(800x600): CollectionBoard favorites, tag rail & CollectionCard color picker', async () => {
      await dismissActiveOverlays(page);
      const favBtn = page.locator('.header-icon-btn[aria-pressed]').first();
      await favBtn.click();
      try {
        await page.waitForSelector('.collection-card', { timeout: 8000 });
        await page.waitForTimeout(260);

        const initialFavCount = await page.locator('.collection-card').count();
        // 2 seeded favorites + 1 auto-favorited quick note from earlier check
        if (initialFavCount < 2 || initialFavCount > 3) {
          throw new Error(`Expected 2-3 favorite cards, got ${initialFavCount}`);
        }
        assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-collection');

        // Test CollectionCard color picker hit-test (AGENTS.md cross-view parity)
        const firstFavCard = page.locator('.collection-card').first();
        await firstFavCard.hover();
        await page.waitForTimeout(160);
        const favColorBtn = firstFavCard.locator('.badge-color').first();
        if (await favColorBtn.count() > 0) {
          await favColorBtn.click();
          await page.waitForSelector('.compact-card-color-picker', { timeout: 5000 });
          await assertHitTestable(page, '.compact-card-color-picker .compact-card-color-dot', 'collection-color-dot');
          await page.locator('.compact-card-color-picker .compact-card-color-dot').nth(1).click();
          await page.waitForTimeout(180);
        }

        const designChip = page.locator('.collection-tag-chip').filter({ hasText: '设计' }).first();
        await designChip.click();
        await page.waitForTimeout(260);
        const taggedFavCount = await page.locator('.collection-card').count();
        if (taggedFavCount !== 1) throw new Error(`Expected 1 Collection card for 设计, got ${taggedFavCount}`);

        const shot = path.join(outputDir, '05-normal-800x600-collection.png');
        await page.screenshot({ path: shot });
        return { initialFavCount, taggedFavCount, screenshot: shot };
      } finally {
        if ((await favBtn.getAttribute('aria-pressed')) === 'true') {
          await favBtn.click();
          await page.waitForSelector('.compact-card', { timeout: 8000 });
          await page.waitForTimeout(260);
        }
      }
    });

    await runCheck(results, 'normal(800x600): MultiSelectBar & TextCompareModal split/unified diff & context menu compareWithLatest', async () => {
      await dismissActiveOverlays(page);
      // 1) Test right-click "与最新文本对比" directly on card 2 (pure text vs card 1 latest text)
      await page.locator('.compact-card').nth(1).click({ button: 'right' });
      await page.waitForSelector('.history-context-menu', { timeout: 5000 });
      const compareLatestBtn = page.locator('.history-context-menu-item').filter({ hasText: /与最新文本对比|Compare with latest/i }).first();
      await compareLatestBtn.click();
      await page.waitForSelector('.text-compare-modal', { timeout: 8000 });
      await page.waitForTimeout(220);

      assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-text-compare-modal-latest');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(180);

      // 2) Enter multi-select via context menu on card 1, select card 2, open TextCompareModal
      await page.locator('.compact-card').nth(0).click({ button: 'right' });
      await page.waitForSelector('.history-context-menu', { timeout: 5000 });
      await page.locator('.history-context-menu-item').filter({ hasText: /进入多选|multi-select/i }).first().click();
      await page.waitForSelector('.multi-select-bar', { timeout: 6000 });
      await page.locator('.compact-card').nth(1).click();
      await page.waitForTimeout(220);

      const barBox = await page.locator('.multi-select-bar').boundingBox();
      assertBoxInsideViewport(barBox, viewport, 'normal-multi-select-bar', 200, 32);

      // Click Compare button in MultiSelectBar -> opens TextCompareModal in Split mode on 800x600
      const compareBtn = page.locator('.multi-select-bar .multi-select-btn').filter({ hasText: /对比|Compare/i }).first();
      await compareBtn.click();
      await page.waitForSelector('.text-compare-modal.is-split', { timeout: 8000 });
      await page.waitForTimeout(240);

      assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-text-compare-modal');
      const compareShot = path.join(outputDir, '05b-normal-800x600-compare.png');
      await page.screenshot({ path: compareShot });

      await page.keyboard.press('Escape');
      await page.waitForTimeout(180);
      if (await page.locator('.multi-select-clear-btn').count() > 0) {
        await page.locator('.multi-select-clear-btn').first().click();
        await page.waitForTimeout(220);
      }
      await page.evaluate(() => {
        const scroller = document.querySelector('[data-testid="virtuoso-scroller"], .history-virtual-list');
        if (scroller) scroller.scrollTop = 0;
      });
      await page.waitForTimeout(240);
      return { barBox, screenshot: compareShot };
    });

    await runCheck(results, 'normal(800x600): EditModal, ShareModal, AIAssistantWorkspace & ShortcutHelp', async () => {
      await dismissActiveOverlays(page);

      // 1) EditModal via context menu "编辑原文"
      const firstCard = page.locator('.compact-card').first();
      await firstCard.scrollIntoViewIfNeeded();
      await page.waitForTimeout(160);
      await firstCard.click({ button: 'right' });
      await page.waitForSelector('.history-context-menu', { timeout: 5000 });
      await page.locator('.history-context-menu-item').filter({ hasText: /编辑原文|Edit Original/i }).first().click();
      await page.waitForSelector('.edit-modal', { timeout: 6000 });
      await page.waitForTimeout(180);
      const editModalBox = await page.locator('.edit-modal').boundingBox();
      assertBoxInsideViewport(editModalBox, viewport, 'normal-edit-modal', 360, 260);
      await assertButtonsNotSquished(page, '.edit-modal-footer button', 'normal-edit-modal-footer', { minWidth: 52, maxHeight: 46 });
      const editModalShot = path.join(outputDir, '05c-normal-800x600-edit-modal.png');
      await page.screenshot({ path: editModalShot });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);

      // 2) ShareModal via context menu "分享"
      await page.locator('.compact-card').first().click({ button: 'right' });
      await page.waitForSelector('.history-context-menu', { timeout: 5000 });
      await page.locator('.history-context-menu-item').filter({ hasText: /^分享$|^Share$/i }).first().click();
      await page.waitForSelector('.share-modal', { timeout: 6000 });
      await page.waitForTimeout(180);
      const shareModalBox = await page.locator('.share-modal').boundingBox();
      assertBoxInsideViewport(shareModalBox, viewport, 'normal-share-modal', 300, 180);
      const shareText = await page.locator('.share-modal').innerText();
      if (/TypeError|undefined|null/i.test(shareText)) {
        throw new Error(`ShareModal rendered unexpected runtime error text: ${shareText.slice(0, 120)}`);
      }
      const shareShot = path.join(outputDir, '05d-normal-800x600-share-modal.png');
      await page.screenshot({ path: shareShot });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);

      // 3) ShortcutHelpOverlay via Shift+/
      await page.keyboard.press('Shift+Slash');
      await page.waitForSelector('.shortcut-help-modal', { timeout: 5000 });
      await page.waitForTimeout(160);
      const helpBox = await page.locator('.shortcut-help-modal').boundingBox();
      assertBoxInsideViewport(helpBox, viewport, 'normal-shortcut-help', 300, 200);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(180);

      // 4) AIAssistantWorkspace inside PreviewPanel
      await page.locator('.compact-card').first().click();
      await page.waitForSelector('.preview-panel:not(.preview-panel--empty)', { timeout: 6000 });
      await page.waitForTimeout(180);
      const aiBtn = page.locator('.preview-toolbar button[title*="AI"], .preview-toolbar .preview-tool-btn').first();
      await aiBtn.click();
      await page.waitForSelector('.ai-workspace-root', { timeout: 6000 });
      await page.waitForTimeout(200);
      assertNoOverflow(await measureViewportOverflow(page), viewport, 'normal-ai-workspace');
      const aiShot = path.join(outputDir, '05e-normal-800x600-ai-workspace.png');
      await page.screenshot({ path: aiShot });
      await dismissActiveOverlays(page);
      return { editModalBox, shareModalBox, helpBox, editModalShot, shareShot, aiShot };
    });

    await runCheck(results, 'normal(800x600): Settings modal tabs, stacked toggles & Diagnostics', async () => {
      await dismissActiveOverlays(page);
      await page.locator('.settings-btn').first().click();
      await page.waitForSelector('.settings-modal', { timeout: 8000 });
      await page.waitForTimeout(240);

      const modalBox = await page.locator('.settings-modal').boundingBox();
      assertBoxInsideViewport(modalBox, viewport, 'normal-settings-modal', 480, 360);
      const generalShot = path.join(outputDir, '06-normal-800x600-settings-general.png');
      await page.screenshot({ path: generalShot });

      const tabs = page.locator('.settings-tabs [role="tab"]');
      const tabCount = await tabs.count();
      if (tabCount < 4) throw new Error(`Expected >=4 Settings tabs, found ${tabCount}`);

      let integrationsShot = null;
      for (let i = 0; i < tabCount; i += 1) {
        const tab = tabs.nth(i);
        const tabText = (await tab.innerText()).trim();
        await tab.click();
        await page.waitForTimeout(180);
        assertNoOverflow(await measureViewportOverflow(page), viewport, `normal-settings-tab-${i}`);
        await assertToggleRowsStacked(page, `normal-settings-tab-${i}`);
        if (/可选功能|集成|Integrat|Optional/i.test(tabText) && !integrationsShot) {
          integrationsShot = path.join(outputDir, '07-normal-800x600-settings-integrations.png');
          await page.screenshot({ path: integrationsShot });
        }
      }

      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      if (await page.locator('.settings-modal').count() !== 0) {
        throw new Error('Settings modal failed to close on Escape');
      }
      return { tabCount, modalBox, generalShot, integrationsShot };
    });

    await runCheck(results, 'normal(800x600): live Normal <-> Mini mode toggle round-trip', async () => {
      await dismissActiveOverlays(page);
      await page.locator('.titlebar-layout-btn').first().click();
      await page.waitForSelector('.app.mini-mode', { timeout: 5000 });
      await page.waitForSelector('.titlebar-mini-flow-btn', { timeout: 5000 });
      await page.locator('.titlebar-mini-flow-btn').first().click();
      await page.waitForSelector('.app:not(.mini-mode)', { timeout: 5000 });
      return { roundTrip: true };
    });

    await runCheck(results, 'normal(800x600): zero pageerror & zero console.error', async () => {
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
