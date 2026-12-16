import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearCodeDetectionCache,
  detectAndUpdateCodeLanguage,
} from '../src/services/codeDetectionService.js';
import { createItemActions } from '../src/store/modules/itemActions.js';

test('vite.config.js never exposes bare TAURI_ envPrefix (prevents bundling signing keys)', () => {
  const source = fs.readFileSync(path.resolve('vite.config.js'), 'utf8');
  assert.doesNotMatch(source, /['"]TAURI_['"]/);
  assert.match(source, /['"]TAURI_ENV_['"]/);
});

test('FilePreview slimming removes PdfPreview, pdfjs-dist, react-file-icon, directory browsing, and dynamic asset scope expansion', () => {
  assert.equal(fs.existsSync(path.resolve('src/components/Panel/PdfPreview.jsx')), false);

  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  assert.equal(pkg.dependencies?.['pdfjs-dist'], undefined);
  assert.equal(pkg.dependencies?.['react-file-icon'], undefined);

  const viteConfig = fs.readFileSync(path.resolve('vite.config.js'), 'utf8');
  assert.doesNotMatch(viteConfig, /pdfjs-dist|vendor-pdf/);

  const rustCommands = fs.readFileSync(
    path.resolve('src-tauri/src/commands/clipboard_commands.rs'),
    'utf8',
  );
  assert.doesNotMatch(rustCommands, /asset_protocol_scope\(\)\.allow_file/);
  assert.doesNotMatch(rustCommands, /std::fs::read_dir/);
  assert.match(rustCommands, /const TEXT_PREVIEW_BYTES:\s*usize\s*=\s*4096;/);
  assert.match(rustCommands, /const MAX_TEXT_READ:\s*u64\s*=\s*1024 \* 1024;/);
});

test('CurlBox distillation removes HTTP runner, http_commands.rs, and Fetch/Python codegen', () => {
  assert.equal(fs.existsSync(path.resolve('src-tauri/src/commands/http_commands.rs')), false);

  const bootstrap = fs.readFileSync(path.resolve('src-tauri/src/app_bootstrap.rs'), 'utf8');
  assert.doesNotMatch(bootstrap, /http_commands|send_http_request/);

  const curlBox = fs.readFileSync(path.resolve('src/components/CurlBox/CurlBox.jsx'), 'utf8');
  assert.doesNotMatch(curlBox, /send_http_request|curl-runner|generateFetchCode|generatePythonCode/);

  const curlParser = fs.readFileSync(path.resolve('src/utils/curlParser.js'), 'utf8');
  assert.doesNotMatch(curlParser, /generateFetchCode|generatePythonCode|toPythonLiteral/);
});

test('TextCompareModal replaces legacy ComparePanel with zero panelMode compare coupling', () => {
  assert.equal(fs.existsSync(path.resolve('src/components/Panel/ComparePanel.jsx')), false);
  assert.equal(fs.existsSync(path.resolve('src/components/Panel/CompareCandidateSelector.jsx')), false);
  assert.equal(fs.existsSync(path.resolve('src/store/modules/compareSelection.js')), false);

  const panelIndex = fs.readFileSync(path.resolve('src/components/Panel/index.jsx'), 'utf8');
  assert.doesNotMatch(panelIndex, /ComparePanel|panelMode === 'compare'/);

  const workspaceCss = fs.readFileSync(path.resolve('src/styles/workspace.css'), 'utf8');
  assert.doesNotMatch(workspaceCss, /\.compare-panel/);

  const ctxMenu = fs.readFileSync(path.resolve('src/components/HistoryStream/HistoryContextMenu.jsx'), 'utf8');
  assert.match(ctxMenu, /compareWithLatest/);
});

test('QuickNotePopover and popover backdrop have full-screen non-collapsed dimensions', () => {
  const noteCss = fs.readFileSync(
    path.resolve('src/styles/quick-note-popover.css'),
    'utf8',
  );
  const workspaceCss = fs.readFileSync(
    path.resolve('src/styles/workspace.css'),
    'utf8',
  );

  assert.doesNotMatch(noteCss, /\.quick-note-popover-portal\s*\{[^}]*width:\s*0/i);
  assert.match(
    workspaceCss,
    /\.popover-backdrop-catcher\s*\{[^}]*width:\s*100%[^}]*height:\s*100%/s,
  );
});

test('IntegrationsShareSection unwraps validateRelayBaseUrl().base instead of stringifying object', () => {
  const source = fs.readFileSync(
    path.resolve('src/components/Settings/IntegrationsShareSection.jsx'),
    'utf8',
  );
  assert.match(source, /const\s*\{\s*base:\s*targetUrl\s*\}\s*=\s*validateRelayBaseUrl\(/);
});

test('useIntegrationsSettings only marks emailRelay loaded when authoritative IPC succeeds', () => {
  const source = fs.readFileSync(
    path.resolve('src/components/Settings/hooks/useIntegrationsSettings.js'),
    'utf8',
  );
  assert.match(source, /emailRelay:\s*emailRelayRes\.ok/);
});

test('Settings.css declares Wave 5 base utilities before @media (max-width: 560px) overrides', () => {
  const css = fs.readFileSync(path.resolve('src/Settings.css'), 'utf8');
  const shareCardIdx = css.indexOf('.share-info-card {');
  const shareUrlRowIdx = css.indexOf('.share-url-row {');
  const media560Idx = css.indexOf('@media (max-width: 560px)');
  assert.ok(shareCardIdx > 0, 'expected .share-info-card rule');
  assert.ok(shareUrlRowIdx > 0, 'expected .share-url-row rule');
  assert.ok(media560Idx > 0, 'expected @media (max-width: 560px) block');
  assert.ok(shareCardIdx < media560Idx, '.share-info-card must precede @media (max-width: 560px)');
  assert.ok(shareUrlRowIdx < media560Idx, '.share-url-row must precede @media (max-width: 560px)');
  assert.match(css, /\.share-info-card\s*\{[^}]*flex-direction:\s*column/s);
});

test('tauri.conf.json hardens CSP and omits unused frontend capabilities', () => {
  const conf = JSON.parse(
    fs.readFileSync(path.resolve('src-tauri/tauri.conf.json'), 'utf8'),
  );
  const csp = conf.app.security.csp;
  for (const directive of [
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ]) {
    assert.ok(csp.includes(directive), `CSP missing ${directive}`);
  }

  const perms = new Set(conf.app.security.capabilities[0].permissions);
  for (const removed of [
    'global-shortcut:allow-register',
    'global-shortcut:allow-unregister',
    'global-shortcut:allow-is-registered',
    'core:tray:default',
    'core:menu:default',
    'core:window:allow-available-monitors',
    'core:window:allow-cursor-position',
  ]) {
    assert.equal(perms.has(removed), false, `unused permission still present: ${removed}`);
  }
});

test('clearCodeDetectionCache releases in-flight IDs so subsequent runs can re-detect items', async () => {
  clearCodeDetectionCache();
  let releaseFirst;
  const firstPending = new Promise((resolve) => {
    releaseFirst = resolve;
  });

  const updated = [];
  const items = [
    { id: 'c1', type_: 'text', content: 'const x = 1;\nexport default x;', updated_at: 2 },
    { id: 'c2', type_: 'text', content: 'function f() { return 2; }', updated_at: 1 },
  ];

  let calls = 0;
  const firstRun = detectAndUpdateCodeLanguage(
    items,
    (id, patch) => updated.push({ id, patch }),
    {
      detectLanguage: async () => {
        calls += 1;
        if (calls <= 2) {
          await firstPending;
        }
        return 'javascript';
      },
      invoke: async () => {},
    },
  );

  // Mid-flight cache clear (e.g. lock/clear-all)
  clearCodeDetectionCache();
  releaseFirst();
  await firstRun;

  assert.equal(updated.length, 0, 'aborted pre-clear run must not apply stale updates');

  // After cache clear, the same items must NOT be stuck in inFlightDetectionIds
  await detectAndUpdateCodeLanguage(
    items,
    (id, patch) => updated.push({ id, patch }),
    {
      detectLanguage: async () => 'javascript',
      invoke: async () => {},
    },
  );

  assert.equal(updated.length, 2, 'items must be re-detectable after clearCodeDetectionCache');
  clearCodeDetectionCache();
});

async function withMockTauriInvoke(handler, fn) {
  const prevWindow = globalThis.window;
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: handler,
    },
  };
  try {
    return await fn();
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
}

test('itemActions aborts toggleFavorite store mutation across lockEpoch transitions', async () => {
  const item = { id: 'fav-1', type_: 'text', content: 'secret', is_favorite: false, updated_at: 10 };
  let state = {
    isLocked: false,
    hasPassword: true,
    lockEpoch: 1,
    items: [item],
    itemsById: new Map([[item.id, item]]),
    previewItem: null,
    compareModalItems: null,
    editingItem: null,
    shareModalItem: null,
    itemsRevision: 0,
  };

  let resolveToggle;
  const toggleStarted = new Promise((resolve) => {
    // resolved when invoke('toggle_favorite_item') is actually called inside mutation queue
    resolveToggle = resolve;
  });
  let finishToggle;
  const invoked = [];

  await withMockTauriInvoke((cmd, args) => {
    invoked.push({ cmd, args });
    if (cmd === 'toggle_favorite_item') {
      resolveToggle();
      return new Promise((resolve) => {
        finishToggle = resolve;
      });
    }
    return Promise.resolve(null);
  }, async () => {
    const actions = createItemActions(
      (updater) => {
        state = { ...state, ...(typeof updater === 'function' ? updater(state) : updater) };
      },
      () => state,
    );

    const pendingToggle = actions.toggleFavorite(item);
    await toggleStarted;

    // Simulate app lock occurring while toggle_favorite_item IPC is in flight
    state = { ...state, isLocked: true, lockEpoch: 2, items: [], itemsById: new Map() };
    finishToggle(true);
    await pendingToggle;

    assert.equal(state.items.length, 0, 'locked state must not be mutated by stale toggleFavorite');
    assert.equal(state.itemsRevision, 0, 'itemsRevision must not bump after lockEpoch change');
    assert.equal(invoked.filter((e) => e.cmd === 'toggle_favorite_item').length, 1);
  });
});

test('share-worker enforces no-store cache headers, sanitizes BiDi filenames, and rejects non-12-byte IVs', async () => {
  const { default: worker } = await import('../share-worker/worker.js');
  const store = new Map();
  const env = {
    SHARE_KV: {
      put: async (k, v) => store.set(k, v),
      get: async (k) => store.get(k) ?? null,
    },
  };

  const validIv = 'AAAAAAAAAAAAAAAA'; // 12 bytes
  // Reject 3-byte IV
  const badIvResp = await worker.fetch(new Request('https://share.test/api/share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Qollect-Client': 'qollect-desktop' },
    body: JSON.stringify({ ciphertext: 'YWJj', iv: 'AAAA', type: 'text' }),
  }), env);
  assert.equal(badIvResp.status, 400);

  // Sanitize path traversal + BiDi override in filename
  const uploadResp = await worker.fetch(new Request('https://share.test/api/share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Qollect-Client': 'qollect-desktop' },
    body: JSON.stringify({
      ciphertext: 'YWJj',
      iv: validIv,
      type: 'file',
      filename: '../../evil\u202Egpj.exe',
    }),
  }), env);
  assert.equal(uploadResp.status, 200);
  const { id } = await uploadResp.json();
  assert.equal(id.length, 12);

  const jsonResp = await worker.fetch(new Request(`https://share.test/s/${id}?format=json`), env);
  assert.equal(jsonResp.status, 200);
  assert.match(jsonResp.headers.get('Cache-Control') || '', /no-store/);
  const stored = await jsonResp.json();
  assert.doesNotMatch(stored.filename, /[\\/\u202E]/);

  const htmlResp = await worker.fetch(new Request(`https://share.test/s/${id}`), env);
  assert.equal(htmlResp.status, 200);
  assert.match(htmlResp.headers.get('Cache-Control') || '', /no-store/);
  assert.equal(htmlResp.headers.get('Pragma'), 'no-cache');

  const docsResp = await worker.fetch(new Request('https://share.test/docs'), env);
  assert.equal(docsResp.status, 200);
  const docsCsp = docsResp.headers.get('Content-Security-Policy') || '';
  assert.match(docsCsp, /frame-ancestors 'none'/);
  assert.equal(docsResp.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(docsResp.headers.get('Referrer-Policy'), 'no-referrer');
});

test('Playwright smoke discoveries: preview overlay above header, fit-content alias hit-area, stacked SettingToggleRow, non-blocking toast, copied toolbar bg, and QuickNote focus preservation', () => {
  const workspaceCss = fs.readFileSync(path.resolve('src/styles/workspace.css'), 'utf8');
  const historyCss = fs.readFileSync(path.resolve('src/styles/history.css'), 'utf8');
  const settingsCss = fs.readFileSync(path.resolve('src/Settings.css'), 'utf8');
  const baseCss = fs.readFileSync(path.resolve('src/styles/base.css'), 'utf8');
  const previewCss = fs.readFileSync(path.resolve('src/styles/preview.css'), 'utf8');
  const historyIndexJsx = fs.readFileSync(path.resolve('src/components/HistoryStream/index.jsx'), 'utf8');

  assert.match(
    workspaceCss,
    /\.workspace\.preview-overlay-active\s+\.polymorphic-panel\s*\{[^}]*z-index:\s*calc\(var\(--z-header\)\s*\+\s*20\)/s,
  );
  assert.match(
    historyCss,
    /\.compact-card-alias-header\s*\{[^}]*width:\s*fit-content/s,
  );
  assert.match(
    settingsCss,
    /\.sg-row\s*>\s*span:first-child:not\(\.toggle-label-group\)/,
  );
  assert.match(
    baseCss,
    /\.app-feedback-toast\s*\{[^}]*pointer-events:\s*none/s,
  );
  assert.match(
    previewCss,
    /html:not\(\.dark-mode\)\s+\.preview-tool-btn\.secondary:not\(\.copied\):not\(\.active\)/,
  );
  assert.match(
    previewCss,
    /\.preview-action-toast\s*\{[^}]*top:\s*52px;[^}]*pointer-events:\s*none/s,
  );
  assert.match(
    historyIndexJsx,
    /const handleCloseQuickNote = useCallback\(\(\) => \{\s*setQuickNotePopoverState\(null\);\s*\}, \[\]\);/,
  );
});

test('PreviewPanel & FilePreview declutter: no compact radius brackets, no double footer lines, and lightweight file list with 4KB text peek', () => {
  const previewCss = fs.readFileSync(path.resolve('src/styles/preview.css'), 'utf8');
  const filePreviewJsx = fs.readFileSync(path.resolve('src/components/Panel/FilePreview.jsx'), 'utf8');
  const headerNavJsx = fs.readFileSync(path.resolve('src/components/Panel/PreviewHeaderNav.jsx'), 'utf8');

  assert.doesNotMatch(previewCss, /\.file-preview-markdown-wrapper/);
  assert.doesNotMatch(
    previewCss,
    /\.density-compact\s+\.preview-tags-section,\s*\.density-compact\s+\.preview-note-section,\s*\.density-compact\s+\.preview-meta,\s*\.density-compact\s+\.preview-toolbar\s*\{[^}]*border-radius:/s,
  );
  assert.match(
    previewCss,
    /\.preview-meta,\s*\.density-compact\s+\.preview-meta\s*\{[^}]*border:\s*none;/s,
  );
  assert.doesNotMatch(
    previewCss,
    /\.preview-meta,\s*\.density-compact\s+\.preview-meta\s*\{[^}]*border-top:/s,
  );
  assert.doesNotMatch(filePreviewJsx, /MarkdownView|PdfPreview|<audio|<video|directory_items/);
  assert.match(filePreviewJsx, /includeTextPreview:\s*allowTextPeek/);
  assert.match(filePreviewJsx, /filePreview\.folderLabel/);
  assert.match(filePreviewJsx, /filePreview\.expandTextPeek/);
  assert.match(headerNavJsx, /preview-tags-section \$\{isTagsEmpty \? 'is-empty' : ''\}/);
});
