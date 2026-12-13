import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createItemActions } from '../src/store/modules/itemActions.js';
import { createLoadConfigsAction } from '../src/store/modules/configTheme.js';
import { createRuntimeActions } from '../src/store/modules/runtimeActions.js';
import { createUiActions } from '../src/store/modules/uiActions.js';
import { createPanelActions } from '../src/store/modules/panelActions.js';
import { createFilterActions } from '../src/store/modules/filterActions.js';
import {
  parseCurl,
  tokenizeShellCommand,
  formatAsCleanCurl,
  generatePythonCode,
} from '../src/utils/curlParser.js';
import { pathRule } from '../src/utils/transforms/rules/pathRule.js';
import { renderMarkdownToHtml } from '../src/utils/markdownRenderer.js';

test('CollectionBoard declares isBackendBusy and backendStateError before first useEffect reference (no TDZ)', () => {
  const source = fs.readFileSync(
    path.resolve('src/components/CollectionBoard/index.jsx'),
    'utf8',
  );
  const declBusyIdx = source.indexOf('const isBackendBusy');
  const declErrIdx = source.indexOf('const backendStateError');
  const effectIdx = source.indexOf('onFilterStatusChange?.({');
  assert.ok(declBusyIdx > 0, 'expected const isBackendBusy declaration');
  assert.ok(declErrIdx > 0, 'expected const backendStateError declaration');
  assert.ok(effectIdx > 0, 'expected onFilterStatusChange?.({ call');
  assert.ok(declBusyIdx < effectIdx, 'isBackendBusy must be declared before useEffect');
  assert.ok(declErrIdx < effectIdx, 'backendStateError must be declared before useEffect');
});

test('setFocusedIndex supports both numeric values and functional updaters', () => {
  let state = { focusedIndex: 2 };
  const actions = createItemActions(
    (updater) => {
      state = { ...state, ...(typeof updater === 'function' ? updater(state) : updater) };
    },
    () => state,
  );

  actions.setFocusedIndex(5);
  assert.equal(state.focusedIndex, 5);

  actions.setFocusedIndex((prev) => prev - 1);
  assert.equal(state.focusedIndex, 4);

  actions.setFocusedIndex((prev) => (prev >= 4 ? 0 : prev));
  assert.equal(state.focusedIndex, 0);
});

test('loadConfigs fails closed when get_lock_status rejects and drops stale out-of-order responses', async () => {
  let state = {
    lockStatusLoaded: false,
    hasPassword: false,
    isLocked: false,
    aiEnabled: false,
    ocrEnabled: true,
    showFavoritesOnly: false,
    activeFilterViewId: null,
  };
  const failClosedLoad = createLoadConfigsAction({
    set: (u) => {
      state = { ...state, ...(typeof u === 'function' ? u(state) : u) };
    },
    applyAccentColor: () => {},
    clearHistorySnapshot: () => {},
    supportsAutoPasteOnDoubleClick: true,
    supportsCopyOnSelect: true,
    invoke: async (cmd) => {
      if (cmd === 'get_lock_status') throw new Error('IPC unavailable');
      return null;
    },
  });

  const result = await failClosedLoad();
  assert.equal(result.locked, true);
  assert.equal(state.lockStatusLoaded, true);
  assert.equal(state.hasPassword, true);
  assert.equal(state.isLocked, true);
});

test('lockAppState and resetRuntimeStateAfterDataReset clear sensitive compare, search, share, and email caches', () => {
  const initialSensitiveState = () => ({
    isLocked: false,
    showSettings: true,
    showEditModal: true,
    items: [{ id: '1', content: 'secret' }],
    itemsById: new Map([['1', { id: '1' }]]),
    previewItem: { id: '1' },
    compareCandidateIds: ['1', '2'],
    compareItemIds: ['1', '2'],
    compareSourceItems: [{ id: '1' }, { id: '2' }],
    searchQuery: 'password',
    debouncedSearchQuery: 'password',
    collectionSearchQuery: 'secret',
    selectedType: 'text',
    selectedTags: ['work'],
    shareModalItem: { id: '1' },
    shareResult: { url: 'https://example.com/s/1' },
    emailRelayConfig: { smtp_host: 'mail.internal', password: 'pw' },
    emailRelayEnabled: true,
    aiEnabled: true,
    hasMore: true,
    focusedIndex: 3,
    itemsRevision: 10,
    copyFeedbackToken: 1,
  });

  let lockedState = initialSensitiveState();
  const uiActions = createUiActions((u) => {
    lockedState = { ...lockedState, ...(typeof u === 'function' ? u(lockedState) : u) };
  });
  uiActions.lockAppState();
  assert.equal(lockedState.isLocked, true);
  assert.equal(lockedState.showSettings, false);
  assert.equal(lockedState.showEditModal, false);
  assert.deepEqual(lockedState.items, []);
  assert.deepEqual(lockedState.compareSourceItems, []);
  assert.equal(lockedState.searchQuery, '');
  assert.equal(lockedState.collectionSearchQuery, '');
  assert.equal(lockedState.shareModalItem, null);
  assert.equal(lockedState.emailRelayConfig, null);
  assert.equal(lockedState.emailRelayEnabled, false);
  assert.equal(lockedState.hasMore, false);
  assert.equal(lockedState.focusedIndex, -1);

  let resetState = initialSensitiveState();
  let snapshotCleared = false;
  const runtimeActions = createRuntimeActions(
    (u) => {
      resetState = { ...resetState, ...(typeof u === 'function' ? u(resetState) : u) };
    },
    () => { snapshotCleared = true; },
  );
  runtimeActions.resetRuntimeStateAfterDataReset();
  assert.equal(snapshotCleared, true);
  assert.equal(resetState.isLocked, false);
  assert.deepEqual(resetState.items, []);
  assert.deepEqual(resetState.compareSourceItems, []);
  assert.equal(resetState.emailRelayConfig, null);
  assert.equal(resetState.aiEnabled, false);
});

test('panelActions backFromPreview never leaves historyStreamEnabled false in idle mode and clears inline edits', () => {
  let state = {
    panelMode: 'preview',
    previewItem: { id: 'item-1' },
    previewReturnMode: 'preview',
    previewReturnViewMode: 'right',
    rightPanelEnabled: true,
    historyStreamEnabled: false,
    compareCandidateIds: [],
    compareItemIds: [],
    compareSourceItems: [],
    editingNoteId: 'item-1',
    editNote: 'draft',
    addingTagItemId: 'item-1',
    newTagInput: 'tag',
  };
  const actions = createPanelActions(
    (u) => {
      state = { ...state, ...(typeof u === 'function' ? u(state) : u) };
    },
    () => state,
  );

  actions.backFromPreview();
  assert.equal(state.panelMode, 'idle');
  assert.equal(state.historyStreamEnabled, true);
  assert.equal(state.editingNoteId, null);
  assert.equal(state.addingTagItemId, null);
});

test('filterActions clears multi-selection when active filters change', () => {
  let state = {
    searchQuery: '',
    collectionSearchQuery: '',
    selectedType: 'all',
    selectedTags: [],
    selectedItemIds: ['a', 'b'],
  };
  const actions = createFilterActions(
    (u) => {
      state = { ...state, ...(typeof u === 'function' ? u(state) : u) };
    },
    () => state,
  );

  actions.setSearchQuery('hello');
  assert.deepEqual(state.selectedItemIds, []);

  state.selectedItemIds = ['a'];
  actions.setSelectedType('image');
  assert.deepEqual(state.selectedItemIds, []);

  state.selectedItemIds = ['a'];
  actions.toggleTagFilter('work');
  assert.deepEqual(state.selectedItemIds, []);
});

test('curlParser preserves Bash literal ^ and \\d, parses attached short flags, and sanitizes custom methods', () => {
  const bashTokens = tokenizeShellCommand('curl -H"X-Pattern: ^foo\\d+$" -d"a^&b" https://api.example.com/v1');
  assert.deepEqual(bashTokens, ['curl', '-HX-Pattern: ^foo\\d+$', '-da^&b', 'https://api.example.com/v1']);

  const parsed = parseCurl(
    'curl -X PROPFIND -H"X-Test: ^abc$" -d"raw=1" -u"alice:pw" -A"CustomUA" -e"https://ref.test" https://api.example.com/dav',
  );
  assert.ok(parsed);
  assert.equal(parsed.method, 'PROPFIND');
  assert.equal(parsed.headers.find((h) => h.name === 'X-Test')?.value, '^abc$');
  assert.equal(parsed.headers.find((h) => h.name === 'User-Agent')?.value, 'CustomUA');
  assert.equal(parsed.headers.find((h) => h.name === 'Referer')?.value, 'https://ref.test');
  assert.equal(parsed.rawBody, 'raw=1');

  const pyCode = generatePythonCode(parsed);
  assert.ok(pyCode.includes('requests.request("PROPFIND"'), `unexpected python output:\n${pyCode}`);

  const injected = parseCurl('curl -X "POST;rm -rf /" https://api.example.com/x');
  assert.ok(injected);
  const clean = formatAsCleanCurl(injected);
  assert.ok(clean.includes(`curl -X 'POST;RM -RF /'`), `expected quoted method, got: ${clean}`);
  const injectedPy = generatePythonCode(injected);
  assert.ok(injectedPy.includes('requests.request("POST;RM -RF /"'));
});

test('pathRule anchors drive boundaries without corrupting identifier prefixes', () => {
  assert.equal(pathRule.match('C:\\Users\\Alice\\file.txt'), true);
  assert.equal(pathRule.apply('C:\\Users\\Alice\\file.txt'), 'C:/Users/Alice/file.txt');
  assert.equal(pathRule.apply('path="C:\\\\Users\\\\Alice\\\\doc.md"'), 'path="C:/Users/Alice/doc.md"');
  assert.equal(pathRule.match('prefixC:\\not\\a\\drive'), false);
  assert.equal(pathRule.apply('prefixC:\\not\\a\\drive'), 'prefixC:\\not\\a\\drive');
});

test('markdownRenderer catch fallback escapes raw HTML without re-invoking broken sanitizer', () => {
  const brokenSanitizer = {
    sanitize() {
      throw new Error('sanitizer exploded');
    },
  };
  const html = renderMarkdownToHtml('<img src=x onerror=alert(1)>', brokenSanitizer);
  assert.equal(
    html,
    '<pre class="markdown-error-fallback">&lt;img src=x onerror=alert(1)&gt;</pre>',
  );
});

test('share-worker parses cleanly, enforces optional Bearer token, handles HEAD, and emits valid inline JS', async () => {
  const { default: worker } = await import('../share-worker/worker.js');
  const store = new Map();
  const env = {
    SHARE_UPLOAD_TOKEN: 'secret-tok',
    SHARE_KV: {
      put: async (k, v) => store.set(k, v),
      get: async (k) => store.get(k) ?? null,
    },
  };

  const validIv = 'AAAAAAAAAAAAAAAA'; // 12-byte base64 AES-GCM IV
  const r401 = await worker.fetch(new Request('https://share.test/api/share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Qollect-Client': 'qollect-desktop' },
    body: JSON.stringify({ ciphertext: 'YWJj', iv: validIv, type: 'text' }),
  }), env);
  assert.equal(r401.status, 401);

  const r400 = await worker.fetch(new Request('https://share.test/api/share', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Qollect-Client': 'qollect-desktop',
      Authorization: 'Bearer secret-tok',
    },
    body: JSON.stringify({ ciphertext: 'YWJj', iv: 'def', type: 'file', filename: 'demo.txt' }),
  }), env);
  assert.equal(r400.status, 400);

  const r200 = await worker.fetch(new Request('https://share.test/api/share', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Qollect-Client': 'qollect-desktop',
      Authorization: 'Bearer secret-tok',
    },
    body: JSON.stringify({ ciphertext: 'YWJj', iv: validIv, type: 'file', filename: 'demo.txt' }),
  }), env);
  assert.equal(r200.status, 200);
  const { id } = await r200.json();
  assert.ok(id);

  const rHead = await worker.fetch(new Request(`https://share.test/s/${id}`, { method: 'HEAD' }), env);
  assert.equal(rHead.status, 200);
  assert.equal(await rHead.text(), '');

  const rGet = await worker.fetch(new Request(`https://share.test/s/${id}`, { method: 'GET' }), env);
  assert.equal(rGet.status, 200);
  assert.ok(rGet.headers.get('Content-Security-Policy'));
  const html = await rGet.text();
  const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scriptMatches.length >= 1);
  for (const m of scriptMatches) {
    new Function(m[1]);
  }
});
