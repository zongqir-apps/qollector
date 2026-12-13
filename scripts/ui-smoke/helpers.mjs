export async function createSeededPage(browser, {
  viewport,
  windowMode,
  appVersion,
  baseUrl,
  themeMode = 'light',
  language = 'zh-CN',
}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: language,
    colorScheme: themeMode === 'dark' ? 'dark' : 'light',
  });

  await context.addInitScript(({ mode, version, theme, lang }) => {
    localStorage.clear();
    localStorage.setItem('qollect-tour-completed', 'true');
    localStorage.setItem('qollect-release-notes-seen-v1', version);
    localStorage.setItem('qollect-window-mode', mode);
    localStorage.setItem('qollect-history-stream-enabled', 'true');
    localStorage.setItem('qollect.mock.generalConfig.v1', JSON.stringify({
      language: lang,
      theme_mode: theme,
    }));
  }, { mode: windowMode, version: appVersion, theme: themeMode, lang: language });

  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (error) => {
    pageErrors.push(String(error?.message || error));
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      consoleErrors.push(`HTTP ${res.status()} ${res.url()}`);
    }
  });

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.app', { timeout: 15000 });
  await page.waitForSelector('.compact-card', { timeout: 15000 });
  await page.waitForTimeout(350);

  return { context, page, pageErrors, consoleErrors };
}

export async function measureViewportOverflow(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const app = document.querySelector('.app');
    const appRect = app ? app.getBoundingClientRect() : null;
    const errorBoundary = document.querySelector('.error-boundary-fallback, .error-boundary');
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      docScrollWidth: doc.scrollWidth,
      docClientWidth: doc.clientWidth,
      appScrollWidth: app ? app.scrollWidth : 0,
      appClientWidth: app ? app.clientWidth : 0,
      appRight: appRect ? Math.round(appRect.right) : 0,
      hasErrorBoundary: Boolean(errorBoundary),
    };
  });
}

export function assertNoOverflow(metrics, viewport, label) {
  if (metrics.hasErrorBoundary) {
    throw new Error(`[${label}] ErrorBoundary fallback rendered`);
  }
  if (metrics.docScrollWidth > viewport.width + 2) {
    throw new Error(
      `[${label}] Horizontal document overflow: scrollWidth=${metrics.docScrollWidth} > viewport=${viewport.width}`,
    );
  }
  if (metrics.appScrollWidth > viewport.width + 2) {
    throw new Error(
      `[${label}] Horizontal .app overflow: scrollWidth=${metrics.appScrollWidth} > viewport=${viewport.width}`,
    );
  }
}

export function assertBoxInsideViewport(box, viewport, label, minWidth = 80, minHeight = 32) {
  if (!box) {
    throw new Error(`[${label}] Element missing or not visible`);
  }
  if (box.width < minWidth || box.height < minHeight) {
    throw new Error(
      `[${label}] Unexpectedly collapsed box: ${Math.round(box.width)}x${Math.round(box.height)} (min ${minWidth}x${minHeight})`,
    );
  }
  if (
    box.x < -2
    || box.y < -2
    || box.x + box.width > viewport.width + 2
    || box.y + box.height > viewport.height + 2
  ) {
    throw new Error(
      `[${label}] Box clipped outside ${viewport.width}x${viewport.height}: x=${Math.round(box.x)}, y=${Math.round(box.y)}, w=${Math.round(box.width)}, h=${Math.round(box.height)}`,
    );
  }
}

export async function assertHitTestable(page, selector, label) {
  const result = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { ok: false, reason: `selector not found: ${sel}` };
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) {
      return { ok: false, reason: `zero-sized element: ${sel}` };
    }
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const topEl = document.elementFromPoint(cx, cy);
    const ok = Boolean(topEl && (topEl === el || el.contains(topEl) || topEl.contains(el)));
    return {
      ok,
      top: topEl ? `${topEl.tagName.toLowerCase()}.${String(topEl.className || '')}` : 'null',
      rect: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        w: Math.round(rect.width),
        h: Math.round(rect.height),
      },
    };
  }, selector);

  if (!result.ok) {
    throw new Error(`[${label}] Hit-test failed: ${JSON.stringify(result)}`);
  }
  return result;
}

export async function assertButtonsNotSquished(page, selector, label, { minWidth = 48, maxHeight = 48 } = {}) {
  const buttons = await page.evaluate((sel) => (
    [...document.querySelectorAll(sel)]
      .filter((btn) => {
        const s = getComputedStyle(btn);
        const r = btn.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      })
      .map((btn) => {
        const r = btn.getBoundingClientRect();
        return {
          text: (btn.textContent || '').trim(),
          width: Math.round(r.width),
          height: Math.round(r.height),
        };
      })
  ), selector);

  if (buttons.length === 0) {
    throw new Error(`[${label}] Expected >=1 visible button matching ${selector}`);
  }
  for (const btn of buttons) {
    if (btn.width < minWidth || btn.height > maxHeight) {
      throw new Error(`[${label}] Button geometry squished: ${JSON.stringify(btn)}`);
    }
  }
  return buttons;
}

export async function assertToggleRowsStacked(page, label) {
  const check = await page.evaluate(() => {
    const groups = [...document.querySelectorAll('.toggle-label-group')];
    for (const group of groups) {
      const style = getComputedStyle(group);
      const labelEl = group.querySelector('.toggle-label');
      const descEl = group.querySelector('.toggle-desc');
      if (!labelEl || !descEl) continue;
      const lr = labelEl.getBoundingClientRect();
      const dr = descEl.getBoundingClientRect();
      if (lr.width === 0 || dr.width === 0) continue;
      if (style.display !== 'flex' || style.flexDirection !== 'column' || dr.top < lr.bottom - 1) {
        return {
          ok: false,
          display: style.display,
          flexDirection: style.flexDirection,
          labelText: (labelEl.textContent || '').trim(),
          labelBottom: Math.round(lr.bottom),
          descTop: Math.round(dr.top),
        };
      }
    }
    return { ok: true, checkedCount: groups.length };
  });

  if (!check.ok) {
    throw new Error(`[${label}] SettingToggleRow label/desc not stacked: ${JSON.stringify(check)}`);
  }
  return check;
}

export async function dismissActiveOverlays(page) {
  for (let i = 0; i < 4; i += 1) {
    const hasOverlay = await page.evaluate(() => Boolean(
      document.querySelector(
        '.settings-modal, .edit-modal, .share-modal, .shortcut-help-modal, .quick-note-overlay, .quick-note-popover-card, .quick-tag-popover, .history-context-menu, .preview-panel:not(.preview-panel--empty)',
      ),
    ));
    if (!hasOverlay) break;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(160);
  }
}

export async function runCheck(results, name, fn) {
  const startedAt = Date.now();
  try {
    const detail = await fn();
    results.push({
      name,
      status: 'passed',
      durationMs: Date.now() - startedAt,
      detail: detail || {},
    });
    console.log(`✔ ${name} (${Date.now() - startedAt}ms)`);
  } catch (error) {
    results.push({
      name,
      status: 'failed',
      durationMs: Date.now() - startedAt,
      message: String(error?.message || error),
    });
    console.error(`✖ ${name}: ${error?.message || error}`);
  }
}
