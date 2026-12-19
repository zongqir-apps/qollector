import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('Rust SQLite repository bounds pool cache and uses light projection for favorites', () => {
  const repoRs = readRepoFile('src-tauri/src/repository/clipboard_repo.rs');
  assert.ok(repoRs.includes('.pragma("cache_size", "-4000")'), 'expected 4MB per-connection SQLite cache_size');
  assert.ok(repoRs.includes('.max_connections(3)'), 'expected bounded SQLite pool max_connections(3)');
  assert.ok(repoRs.includes('.idle_timeout(Some(Duration::from_secs(90)))'), 'expected SQLite pool idle_timeout');
  assert.ok(repoRs.includes('pub async fn shrink_memory(&self)'), 'expected PRAGMA shrink_memory helper');

  const favFnIdx = repoRs.indexOf('pub async fn get_collection_favorite_items');
  assert.ok(favFnIdx > 0, 'get_collection_favorite_items should exist');
  const favFnSlice = repoRs.slice(favFnIdx, favFnIdx + 700);
  assert.equal(favFnSlice.includes('SELECT * FROM clipboard_items'), false, 'favorites query must not SELECT *');
  assert.ok(favFnSlice.includes('light_projection_columns()'), 'favorites query should reuse light_projection_columns()');
});

test('Rust startup defers OCR & Jieba initialization and wires WebView2 L1 warm sleep lifecycle', () => {
  const bootstrapRs = readRepoFile('src-tauri/src/app_bootstrap.rs');
  assert.equal(bootstrapRs.includes('tokenizer::prewarm'), false, 'Jieba must not eagerly prewarm at startup');
  assert.equal(bootstrapRs.includes('Startup:ocr_prewarm'), false, 'OCR must not eagerly prewarm at startup');
  assert.ok(bootstrapRs.includes('schedule_main_window_idle_sleep'), 'startup should schedule idle sleep for hidden boot');
  assert.ok(bootstrapRs.includes('WindowEvent::Focused(true)'), 'focus events should wake WebView2');

  const lifecycleRs = readRepoFile('src-tauri/src/window_lifecycle.rs');
  assert.ok(lifecycleRs.includes('COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW'), 'expected WebView2 LOW memory target');
  assert.ok(lifecycleRs.includes('COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL'), 'expected WebView2 NORMAL memory target');
  assert.ok(lifecycleRs.includes('controller.SetIsVisible(false)'), 'TrySuspend requires SetIsVisible(false)');
  assert.ok(lifecycleRs.includes('TrySuspend'), 'expected WebView2 TrySuspend call');
  assert.ok(lifecycleRs.includes('wv3.Resume()'), 'expected WebView2 Resume call on wake');
  assert.ok(lifecycleRs.includes('shrink_database_memory'), 'idle sleep should shrink SQLite page cache');

  const trayRs = readRepoFile('src-tauri/src/tray.rs');
  assert.ok(trayRs.includes('show_main_window(&window)'), 'tray show paths should route through show_main_window');
});

test('Frontend suppresses hidden-window refresh churn and eager highlight.js prewarming', () => {
  const runtimeEventsJs = readRepoFile('src/hooks/useAppRuntimeEvents.js');
  assert.equal(runtimeEventsJs.includes('prewarmCodeLanguageDetection'), false, 'must not prewarm highlight.js on startup');
  assert.ok(runtimeEventsJs.includes('pendingHiddenRefresh'), 'clipboard events while hidden should defer until visible');
  assert.ok(runtimeEventsJs.includes('document.hidden'), 'runtime events should inspect document.hidden');

  const historyIndexJsx = readRepoFile('src/components/HistoryStream/index.jsx');
  assert.ok(historyIndexJsx.includes('if (typeof document !== \'undefined\' && document.hidden) return;'), '60s tick must skip hidden ticks');

  const dataLoadingJs = readRepoFile('src/store/modules/dataLoadingActions.js');
  assert.equal(dataLoadingJs.includes('detectAndUpdateCodeLanguage'), false, 'loadItems/loadMore must not trigger eager highlight.js scanning');
});

test('CSS avoids high-cost GPU backdrop-filter blur layers and per-card will-change promotion', () => {
  const cssFiles = [
    'src/styles/titlebar.css',
    'src/styles/search-bar.css',
    'src/styles/collection-board.css',
    'src/styles/tags.css',
    'src/styles/preview.css',
    'src/styles/history.css',
    'src/styles/base.css',
    'src/styles/workspace.css',
    'src/styles/quick-note-popover.css',
    'src/styles/quick-note-overlay.css',
    'src/styles/release-notes.css',
    'src/components/ShortcutHelpOverlay.css',
    'src/components/TextCompareModal/TextCompareModal.css',
    'src/features/ai-assistant/components/AIAssistantWorkspace.css',
  ];

  for (const relPath of cssFiles) {
    const css = readRepoFile(relPath);
    assert.equal(/backdrop-filter:\s*blur\(/i.test(css), false, `${relPath} must not use GPU-heavy backdrop-filter: blur(...)`);
  }

  const historyCss = readRepoFile('src/styles/history.css');
  assert.equal(historyCss.includes('will-change: transform'), false, 'repeating history cards must not permanently promote GPU layers via will-change: transform');
});

test('CollectionSortableGrid virtualizes sort mode with Virtuoso + DragOverlay and tighter page size', () => {
  const sortableGridJsx = readRepoFile('src/components/CollectionBoard/CollectionSortableGrid.jsx');
  assert.ok(sortableGridJsx.includes("from 'react-virtuoso'"), 'CollectionSortableGrid should render through Virtuoso');
  assert.ok(sortableGridJsx.includes('DragOverlay'), 'virtualized drag sort should preserve dragged card via DragOverlay');
  assert.ok(sortableGridJsx.includes('verticalListSortingStrategy'), 'single-column collection sort should use verticalListSortingStrategy');
  assert.ok(sortableGridJsx.includes('initialTopMostItemIndex'), 'entering sort mode should anchor Virtuoso near long-pressed card');
  assert.equal(sortableGridJsx.includes('items.map('), false, 'CollectionSortableGrid must not eagerly map all items into DOM');

  const collDataJs = readRepoFile('src/components/CollectionBoard/hooks/useCollectionBackendData.js');
  const match = collDataJs.match(/COLLECTION_QUERY_PAGE_SIZE\s*=\s*(\d+)/);
  assert.ok(match, 'COLLECTION_QUERY_PAGE_SIZE constant should exist');
  assert.ok(Number(match[1]) <= 80, `COLLECTION_QUERY_PAGE_SIZE should stay bounded (got ${match[1]})`);

  const cardBodyJsx = readRepoFile('src/components/shared/CardContentBody.jsx');
  assert.ok(cardBodyJsx.includes('decoding="async"'), 'card thumbnail images should decode asynchronously');
});
