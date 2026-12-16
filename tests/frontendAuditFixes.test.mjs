import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createItemActions } from '../src/store/modules/itemActions.js';
import { createNoteActions } from '../src/store/modules/noteActions.js';
import { createTagActions } from '../src/store/modules/tagActions.js';
import { createDataLoadingActions } from '../src/store/modules/dataLoadingActions.js';
import * as itemsIndex from '../src/store/modules/itemsIndex.js';
const { buildFavoriteItemIds, buildItemDerivations } = itemsIndex;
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

test('buildItemDerivations drops retired workbench pin indexing exports', () => {
  const items = [
    { id: '1', is_favorite: true, favorite_order: 2, is_pinned: true, workbench_id: 'wb-1' },
    { id: '2', is_favorite: true, favorite_order: 1, is_pinned: false },
  ];
  const derived = buildItemDerivations(items);
  assert.equal('pinnedItemIdsByWorkbench' in derived, false);
  assert.equal('favoriteItemIds' in derived, false);
  assert.equal('buildPinnedItemIdsByWorkbench' in itemsIndex, false);
  assert.equal(derived.itemsById.get('1')?.id, '1');
  assert.deepEqual(buildFavoriteItemIds(items), ['2', '1']);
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

test('applyItemPatchToState atomically updates all views without redundant loadItems reload', async () => {
  const { applyItemPatchToState } = await import('../src/store/modules/itemPatchHelper.js');
  const itemA = { id: 'a', content: 'older', user_note: '', tags: '[]', updated_at: 100 };
  const itemB = { id: 'b', content: 'newer', user_note: '', tags: '[]', updated_at: 200 };
  const baseState = {
    items: [itemB, itemA],
    ...buildItemDerivations([itemB, itemA]),
    previewItem: itemA,
    editingItem: itemA,
    compareModalItems: [itemB, itemA],
    isOrderLocked: false,
    itemsRevision: 5,
  };

  // Unlocked: patching itemA with newer updated_at reorders it to top and syncs all projections
  const nextUnlocked = applyItemPatchToState(baseState, 'a', { user_note: 'pinned note', updated_at: 300 }, { reorder: true });
  assert.equal(nextUnlocked.items[0].id, 'a');
  assert.equal(nextUnlocked.items[0].user_note, 'pinned note');
  assert.equal(nextUnlocked.previewItem.user_note, 'pinned note');
  assert.equal(nextUnlocked.editingItem.user_note, 'pinned note');
  assert.equal(nextUnlocked.compareModalItems[1].user_note, 'pinned note');
  assert.equal(nextUnlocked.itemsRevision, 6);

  // Order locked: keeps original order while still syncing all projections
  const nextLocked = applyItemPatchToState(
    { ...baseState, isOrderLocked: true },
    'a',
    { user_note: 'locked note', updated_at: 300 },
    { reorder: true },
  );
  assert.equal(nextLocked.items[0].id, 'b');
  assert.equal(nextLocked.items[1].user_note, 'locked note');

  // Verify saveNote & addTagToItem do NOT invoke redundant full-table loadItems
  let loadItemsCalls = 0;
  const store = createStoreHarness({
    items: [itemA],
    ...buildItemDerivations([itemA]),
    previewItem: itemA,
    editingItem: itemA,
    editNote: 'single-pass note',
    itemsRevision: 1,
    loadItems: async () => { loadItemsCalls += 1; },
  });

  await withMockTauriInvoke(async (cmd) => {
    if (cmd === 'get_item_by_id') return itemA;
    return null;
  }, async () => {
    const noteActions = createNoteActions(store.set, store.get);
    await noteActions.saveNote(itemA);
    const tagActions = createTagActions(store.set, store.get);
    store.set({ ...tagActions });
    await tagActions.addTagToItem(itemA, 'fresh-tag');
  });

  assert.equal(loadItemsCalls, 0, 'in-place edits should not trigger redundant loadItems reload');
  assert.equal(store.get().itemsRevision, 3);
  assert.equal(store.get().editingItem.user_note, 'single-pass note');
  assert.deepEqual(JSON.parse(store.get().editingItem.tags), ['fresh-tag']);
});

test('createSerializedGeneralConfigPatcher serializes rapid toggles and rolls back only failed fields', async () => {
  const { createSerializedGeneralConfigPatcher, mapGeneralConfigToStorePatch } = await import(
    '../src/components/Settings/hooks/generalConfigPatcherCore.js'
  );

  let config = {
    auto_cleanup_enabled: true,
    cleanup_max_items: 50000,
    copy_on_select_enabled: false,
    auto_paste_on_double_click: false,
    text_chunk_splitter_enabled: false,
  };
  const savedPayloads = [];
  const storePatches = [];

  const patch = createSerializedGeneralConfigPatcher({
    getCurrentConfig: () => config,
    setConfigState: (next) => { config = next; },
    syncToStore: (p) => storePatches.push(mapGeneralConfigToStorePatch(p)),
    invokeSave: async (payload) => {
      savedPayloads.push({ ...payload });
      if (payload.text_chunk_splitter_enabled === true && savedPayloads.length === 2) {
        throw new Error('IPC disk error');
      }
    },
  });

  // Fire 3 rapid updates concurrently: 1 succeeds, 2 fails, 3 succeeds
  const [r1, r2, r3] = await Promise.all([
    patch({ copy_on_select_enabled: true }),
    patch({ text_chunk_splitter_enabled: true }),
    patch({ cleanup_max_items: 1000, auto_paste_on_double_click: true }),
  ]);

  assert.equal(r1.ok, true);
  assert.equal(r2.ok, false);
  assert.equal(r3.ok, true);

  // Patch 1 and Patch 3 must BOTH be preserved; ONLY failed Patch 2 rolled back!
  assert.equal(config.copy_on_select_enabled, true);
  assert.equal(config.text_chunk_splitter_enabled, false);
  assert.equal(config.cleanup_max_items, 1000);
  // Third save payload must already include Patch 1 and have rolled-back Patch 2
  assert.equal(savedPayloads[2].copy_on_select_enabled, true);
  assert.equal(savedPayloads[2].text_chunk_splitter_enabled, false);
  assert.equal(savedPayloads[2].cleanup_max_items, 1000);
  assert.equal(storePatches.some((p) => p.autoPasteOnDoubleClick === true), true);
  assert.equal(
    fs.existsSync(path.join(process.cwd(), 'src/components/HistoryStream/HistoryCleanupFooter.jsx')),
    false,
  );
});

test('Escape hierarchy, unified QuickNote entry, and card single-click child guard invariants', async () => {
  const root = process.cwd();

  // 1. Escape capture + preventDefault guards
  const ctxMenuSrc = fs.readFileSync(path.join(root, 'src/components/HistoryStream/hooks/useHistoryContextMenu.js'), 'utf8');
  assert.equal(ctxMenuSrc.includes('event.preventDefault()') && ctxMenuSrc.includes('event.stopPropagation()'), true);
  const escDismissSrc = fs.readFileSync(path.join(root, 'src/components/hooks/useEscapeDismiss.js'), 'utf8');
  assert.equal(escDismissSrc.includes("addEventListener('keydown', handleKeyDown, true)"), true);
  assert.equal(escDismissSrc.includes('hasActiveModalOverlay()'), true);
  const compareActSrc = fs.readFileSync(path.join(root, 'src/components/HistoryStream/hooks/useHistoryCompareActions.js'), 'utf8');
  assert.equal(compareActSrc.includes('hasActiveModalOverlay()'), true);

  // 2. Shared card click/double-click state machine guards single-click preview against interactive sub-elements
  const cardClickSrc = fs.readFileSync(path.join(root, 'src/hooks/useCardClickDoubleClick.js'), 'utf8');
  const ignoreIdx = cardClickSrc.indexOf('shouldIgnoreCardDoubleClickTarget(event.target, event.currentTarget)');
  const timerIdx = cardClickSrc.indexOf('setTimeout(');
  assert.ok(ignoreIdx > 0 && timerIdx > 0 && ignoreIdx < timerIdx);

  // 3. CollectionBoard filter effect no longer depends on backendItems.length (prevents double searchItemIds)
  const collDataSrc = fs.readFileSync(path.join(root, 'src/components/CollectionBoard/hooks/useCollectionBackendData.js'), 'utf8');
  assert.equal(collDataSrc.includes('backendItems.length'), false);

  // 4. Unified QuickNote entry: openEditModal() routes to isQuickInputOpen and EditModal has no legacy floating mode
  const { createEditModalActions } = await import('../src/store/modules/editModalActions.js');
  let modalState = { isQuickInputOpen: false, showEditModal: false, editingItem: null };
  const modalActions = createEditModalActions(
    (u) => { modalState = { ...modalState, ...(typeof u === 'function' ? u(modalState) : u) }; },
    () => modalState,
  );
  modalActions.openEditModal();
  assert.equal(modalState.isQuickInputOpen, true);
  assert.equal(modalState.showEditModal, false);
  const editModalSrc = fs.readFileSync(path.join(root, 'src/EditModal.jsx'), 'utf8');
  assert.equal(editModalSrc.includes('quick-add-floating'), false);
});
