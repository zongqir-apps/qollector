import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createItemActions } from '../src/store/modules/itemActions.js';
import { createNoteActions } from '../src/store/modules/noteActions.js';
import { createTagActions } from '../src/store/modules/tagActions.js';
import { createDataLoadingActions } from '../src/store/modules/dataLoadingActions.js';
import { buildItemDerivations, buildPinnedItemIdsByWorkbench } from '../src/store/modules/itemsIndex.js';
import { clearHistorySnapshot } from '../src/store/modules/historySnapshot.js';
import { isEditableElement } from '../src/utils/domHelpers.js';
import { clampGlassOpacity, GLASS_MAX, GLASS_MIN } from '../src/utils/glassOpacity.js';
import { renderMarkdownToHtml, MAX_MARKDOWN_RENDER_LENGTH } from '../src/utils/markdownRenderer.js';

function createStoreHarness(initial) {
  let state = {
    items: [],
    itemsById: new Map(),
    favoriteItemIds: [],
    itemsRevision: 0,
    previewItem: null,
    selectedItemIds: [],
    deletedItemIds: [],
    loading: false,
    loadingMore: false,
    hasMore: false,
    isOrderLocked: false,
    ...initial,
  };
  const set = (updater) => {
    const patch = typeof updater === 'function' ? updater(state) : updater;
    state = { ...state, ...patch };
  };
  return { get: () => state, set };
}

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

test('setCardBackground fetches fresh item, preserves concurrent tags/note, and sets content_updated=false', async () => {
  const staleItem = {
    id: 'item-bg-1',
    type_: 'text',
    content: 'hello',
    tags: '["old-tag"]',
    user_note: 'stale note',
    metadata: '{}',
    content_updated: true,
    updated_at: 100,
  };
  const freshBackendItem = {
    ...staleItem,
    tags: '["old-tag","fresh-backend-tag"]',
    user_note: 'concurrently saved note',
    metadata: JSON.stringify({ source_app: 'Terminal' }),
    updated_at: 200,
  };

  let sentUpdate = null;
  const store = createStoreHarness({
    items: [staleItem],
    ...buildItemDerivations([staleItem]),
  });

  await withMockTauriInvoke(async (cmd, args) => {
    if (cmd === 'get_item_by_id') return freshBackendItem;
    if (cmd === 'update_item') {
      sentUpdate = args.item;
      return null;
    }
    return null;
  }, async () => {
    const actions = createItemActions(store.set, store.get);
    await actions.setCardBackground(staleItem, 'sand');
  });

  assert.ok(sentUpdate, 'expected update_item IPC to be invoked');
  assert.equal(sentUpdate.tags, freshBackendItem.tags);
  assert.equal(sentUpdate.user_note, freshBackendItem.user_note);
  assert.equal(sentUpdate.content_updated, false);
  const parsedMeta = JSON.parse(sentUpdate.metadata);
  assert.equal(parsedMeta.source_app, 'Terminal');
  assert.equal(parsedMeta.card_bg, 'sand');
});

test('saveNote and addTagToItem merge onto fresh backend item with content_updated=false', async () => {
  const staleItem = {
    id: 'item-meta-1',
    type_: 'text',
    content: 'snippet',
    tags: '["alpha"]',
    user_note: '',
    metadata: '{}',
    content_updated: true,
    updated_at: 100,
  };
  const freshBackendItem = {
    ...staleItem,
    tags: '["alpha","concurrent"]',
    user_note: 'existing note',
    metadata: JSON.stringify({ card_bg: 'sky' }),
    updated_at: 250,
  };

  const sentUpdates = [];
  const store = createStoreHarness({
    items: [staleItem],
    ...buildItemDerivations([staleItem]),
    editNote: 'updated note',
    loadItems: async () => {},
  });

  await withMockTauriInvoke(async (cmd, args) => {
    if (cmd === 'get_item_by_id') return freshBackendItem;
    if (cmd === 'update_item') {
      sentUpdates.push(args.item);
      return null;
    }
    return null;
  }, async () => {
    const noteActions = createNoteActions(store.set, store.get);
    await noteActions.saveNote(staleItem);

    const tagActions = createTagActions(store.set, store.get);
    store.set({ ...tagActions });
    await tagActions.addTagToItem(staleItem, 'beta');
  });

  assert.equal(sentUpdates.length, 2);
  // saveNote preserved concurrent tags & card_bg metadata and cleared content_updated
  assert.equal(sentUpdates[0].user_note, 'updated note');
  assert.equal(sentUpdates[0].tags, freshBackendItem.tags);
  assert.equal(JSON.parse(sentUpdates[0].metadata).card_bg, 'sky');
  assert.equal(sentUpdates[0].content_updated, false);

  // addTagToItem merged onto fresh backend tags without clobbering concurrent tags or note
  assert.deepEqual(JSON.parse(sentUpdates[1].tags), ['alpha', 'concurrent', 'beta']);
  assert.equal(sentUpdates[1].user_note, freshBackendItem.user_note);
  assert.equal(sentUpdates[1].content_updated, false);
});

test('handleCopyPlainText returns true on success and false on IPC failure', async () => {
  const store = createStoreHarness({});

  const ok = await withMockTauriInvoke(async (cmd) => {
    if (cmd === 'copy_plain_text') return null;
    return null;
  }, async () => {
    const actions = createItemActions(store.set, store.get);
    return actions.handleCopyPlainText('translated text', 'collection');
  });
  assert.equal(ok, true);
  assert.equal(store.get().copiedItemId, 'plain-text');
  assert.equal(store.get().copyFeedbackSource, 'collection');

  const prevError = console.error;
  console.error = () => {};
  let failed;
  try {
    failed = await withMockTauriInvoke(async () => {
      throw new Error('clipboard locked');
    }, async () => {
      const actions = createItemActions(store.set, store.get);
      return actions.handleCopyPlainText('translated text', 'collection');
    });
  } finally {
    console.error = prevError;
  }
  assert.equal(failed, false);
});

test('syncItemsIfStale skips full reload when top item is unchanged and refreshes on change', async () => {
  const initialItem = { id: 'top-1', type_: 'text', content: 'a', updated_at: 500 };
  const newerItem = { id: 'top-2', type_: 'text', content: 'b', updated_at: 600 };
  const store = createStoreHarness({
    items: [initialItem],
    ...buildItemDerivations([initialItem]),
  });

  const calls = [];
  let topReturn = [initialItem];
  let fullReturn = [initialItem];

  await withMockTauriInvoke(async (cmd, args) => {
    calls.push({ cmd, limit: args?.limit });
    if (cmd === 'get_recent_items_light') {
      if (args?.limit === 1) return topReturn;
      return fullReturn;
    }
    return [];
  }, async () => {
    const actions = createDataLoadingActions(store.set, store.get);
    // Attach loadItems onto state so syncItemsIfStale calls get().loadItems()
    store.set({ loadItems: actions.loadItems });

    // Seed lastLoadItemsCompletedAt via an initial load
    fullReturn = [initialItem];
    topReturn = [initialItem];
    await actions.loadItems();
    calls.length = 0;

    // Unchanged top item -> only 1-item probe, no full reload
    const currentTop = store.get().items[0];
    topReturn = [currentTop];
    await actions.syncItemsIfStale();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].limit, 1);

    // Top item changed -> triggers full loadItems
    calls.length = 0;
    topReturn = [newerItem];
    fullReturn = [newerItem, initialItem];
    await actions.syncItemsIfStale();
    assert.equal(calls.length >= 2, true);
    assert.equal(store.get().items[0].id, 'top-2');
  });
});

test('buildItemDerivations drops unused pinnedItemIdsByWorkbench while preserving compatibility export', () => {
  const items = [
    { id: '1', is_favorite: true, favorite_order: 2, is_pinned: true, workbench_id: 'wb-1' },
    { id: '2', is_favorite: true, favorite_order: 1, is_pinned: false },
  ];
  const derived = buildItemDerivations(items);
  assert.equal('pinnedItemIdsByWorkbench' in derived, false);
  assert.deepEqual(derived.favoriteItemIds, ['2', '1']);
  assert.equal(derived.itemsById.get('1')?.id, '1');

  const legacyMap = buildPinnedItemIdsByWorkbench(items);
  assert.deepEqual(legacyMap.get('wb-1'), ['1']);
  assert.equal(typeof clearHistorySnapshot, 'function');
});

test('shared domHelpers, glassOpacity, and localized renderMarkdownToHtml behave cleanly', () => {
  assert.equal(isEditableElement({ tagName: 'INPUT', isContentEditable: false }), true);
  assert.equal(isEditableElement({ tagName: 'TEXTAREA', isContentEditable: false }), true);
  assert.equal(isEditableElement({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isEditableElement({ tagName: 'DIV', isContentEditable: false }), false);

  assert.equal(clampGlassOpacity(0.01), GLASS_MIN);
  assert.equal(clampGlassOpacity(9.99), GLASS_MAX);

  const longMd = '# Title\n\n' + 'a'.repeat(MAX_MARKDOWN_RENDER_LENGTH + 128);
  const html = renderMarkdownToHtml(longMd, null, { truncatedNotice: '已截断 <script>' });
  assert.equal(html.includes('已截断 &lt;script&gt;'), true);
  assert.equal(html.includes('<script>'), false);
});

test('architectural guards: polish.css retired, 0 style-guard baseline, native React 19, no CollectionBoard TDZ', () => {
  const root = process.cwd();

  // 1. polish.css deleted & unimported
  assert.equal(fs.existsSync(path.join(root, 'src/styles/polish.css')), false);
  const stylesIndex = fs.readFileSync(path.join(root, 'src/styles/index.css'), 'utf8');
  assert.equal(stylesIndex.includes('polish.css'), false);

  // 2. style-guard baseline at 0
  const baseline = JSON.parse(fs.readFileSync(path.join(root, 'scripts/style-guard-baseline.json'), 'utf8'));
  assert.equal(baseline.issueCount, 0);

  // 3. CollectionBoard declares isBackendBusy & backendStateError before useEffect reading them
  const boardSource = fs.readFileSync(path.join(root, 'src/components/CollectionBoard/index.jsx'), 'utf8');
  const busyDeclIdx = boardSource.indexOf('const isBackendBusy');
  const errDeclIdx = boardSource.indexOf('const backendStateError');
  const notifyIdx = boardSource.indexOf('onFilterStatusChange?.');
  assert.ok(busyDeclIdx > 0 && errDeclIdx > 0 && notifyIdx > 0);
  assert.ok(busyDeclIdx < notifyIdx, 'isBackendBusy must be declared before onFilterStatusChange effect');
  assert.ok(errDeclIdx < notifyIdx, 'backendStateError must be declared before onFilterStatusChange effect');

  // 4. Native React 19 (no preact dependency) & full src typecheck coverage
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(Boolean(pkg.dependencies?.preact), false);
  assert.equal(Boolean(pkg.devDependencies?.preact), false);
  const tc = JSON.parse(fs.readFileSync(path.join(root, 'tsconfig.typecheck.json'), 'utf8'));
  assert.equal(tc.include.includes('src/**/*'), true);
});

test('structural cleanup guards: lazy locales, retired legacy CSS/Timeline, pruned clipboardService, rightPanel naming', async () => {
  const root = process.cwd();

  // 1. i18n lazy-loads locale bundles per active language (no eager static JSON imports)
  const i18nSource = fs.readFileSync(path.join(root, 'src/i18n/index.js'), 'utf8');
  assert.equal(/^\s*import\s+\w+\s+from\s+['"]\.\/locales\//m.test(i18nSource), false);
  assert.equal(i18nSource.includes("import('./locales/zh-CN.json')"), true);
  assert.equal(i18nSource.includes("import('./locales/en-US.json')"), true);

  // 2. Deleted legacy v1 CSS & unreachable Timeline files stay deleted
  const retiredFiles = [
    'src/styles/item-card.css',
    'src/styles/item-content.css',
    'src/styles/toolbar.css',
    'src/styles/media.css',
    'src/styles/edit-mode.css',
    'src/styles/timeline.css',
    'src/components/Panel/TimelinePanel.jsx',
    'src/components/Panel/TimelineChart.jsx',
    'src/components/Panel/TimelineSummary.jsx',
    'src/store/modules/timelineActions.js',
  ];
  for (const rel of retiredFiles) {
    assert.equal(fs.existsSync(path.join(root, rel)), false, `${rel} should stay deleted`);
  }

  // 3. clipboardService has no dead workbench/pin exports
  const svc = await import('../src/services/clipboardService.js');
  for (const deadName of [
    'toggleItemPin',
    'toggleItemFavorite',
    'updateItem',
    'pinItem',
    'getWorkbenches',
    'createWorkbench',
    'renameWorkbench',
    'deleteWorkbench',
    'getWorkbenchPinnedItems',
    'reorderWorkbenchPinnedItems',
    'getHistoryGroupCounts',
  ]) {
    assert.equal(deadName in svc, false, `dead export ${deadName} should not exist`);
  }

  // 4. Store uses rightPanelEnabled & closeRightPanel semantics (no legacy workbenchPanelEnabled)
  const { createBaseState } = await import('../src/store/modules/baseState.js');
  const { createPanelActions } = await import('../src/store/modules/panelActions.js');
  const { createPanelVisibilityActions } = await import('../src/store/modules/panelVisibilityActions.js');
  const base = createBaseState({
    initialHistorySnapshot: [],
    historyRecentSearches: [],
    collectionRecentSearches: [],
    historyStreamEnabled: true,
  });
  assert.equal('rightPanelEnabled' in base, true);
  assert.equal('workbenchPanelEnabled' in base, false);
  assert.equal('timelineRange' in base, false);
  assert.equal('autoLayoutSwitchEnabled' in base, false);
  assert.equal('sharePendingProvider' in base, false);

  let state = { ...base, panelMode: 'preview', previewItem: { id: '1' } };
  const set = (updater) => {
    state = { ...state, ...(typeof updater === 'function' ? updater(state) : updater) };
  };
  const get = () => state;
  const panelActions = createPanelActions(set, get);
  const visActions = createPanelVisibilityActions(set, get);
  assert.equal(typeof panelActions.closeRightPanel, 'function');
  assert.equal('switchToWorkbench' in panelActions, false);
  assert.equal(typeof visActions.setRightPanelEnabled, 'function');
  assert.equal(typeof visActions.toggleRightPanel, 'function');

  panelActions.closeRightPanel();
  assert.equal(state.panelMode, 'idle');
  assert.equal(state.previewItem, null);
});

test('monolith decomposition guard: no frontend JS/JSX module exceeds 1020 lines', () => {
  const root = process.cwd();
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.js') || entry.name.endsWith('.jsx')) {
        const lines = fs.readFileSync(full, 'utf8').split('\n').length;
        if (lines > 1020) {
          offenders.push(`${path.relative(root, full)}:${lines}`);
        }
      }
    }
  };
  walk(path.join(root, 'src'));
  assert.deepEqual(offenders, [], `oversized modules found: ${offenders.join(', ')}`);
});
