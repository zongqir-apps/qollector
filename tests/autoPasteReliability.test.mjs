import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeAutoPasteResponse } from '../src/store/modules/itemActions.js';
import { pushCopyFeedback, clearCopyFeedbackTimer } from '../src/store/modules/copyFeedback.js';
import {
  PREVIEW_CLICK_DELAY_MS,
  SORT_MODE_LONG_PRESS_MS,
} from '../src/utils/previewInteractionPolicy.js';

const ROOT = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('normalizeAutoPasteResponse parses structured Rust AutoPasteResult and legacy booleans', () => {
  const uipi = normalizeAutoPasteResponse({
    pasted: false,
    reason: 'target_elevated_uipi',
    targetExe: 'WindowsTerminal.exe',
    targetClass: 'CASCADIA_HOSTING_WINDOW_CLASS',
    actualFgExe: null,
    actualFgClass: null,
    focusReady: false,
    isElevated: true,
    settleMs: 0,
    shortcutUsed: null,
  });
  assert.equal(uipi.pasted, false);
  assert.equal(uipi.reason, 'target_elevated_uipi');
  assert.equal(uipi.targetExe, 'WindowsTerminal.exe');
  assert.equal(uipi.isElevated, true);

  const ok = normalizeAutoPasteResponse({
    pasted: true,
    reason: 'ok',
    targetExe: 'Code.exe',
    focusReady: true,
    isElevated: false,
    settleMs: 95,
    shortcutUsed: 'ctrl+v',
  });
  assert.equal(ok.pasted, true);
  assert.equal(ok.reason, 'ok');
  assert.equal(ok.settleMs, 95);
  assert.equal(ok.shortcutUsed, 'ctrl+v');

  const legacyFalse = normalizeAutoPasteResponse(false);
  assert.equal(legacyFalse.pasted, false);
  assert.equal(legacyFalse.reason, 'focus_transfer_failed');

  const legacyTrue = normalizeAutoPasteResponse(true);
  assert.equal(legacyTrue.pasted, true);
  assert.equal(legacyTrue.reason, 'ok');
});

test('pushCopyFeedback propagates and clears structured auto-paste degradation state', () => {
  let state = {
    copiedItemId: null,
    copyFeedbackSource: null,
    copyFeedbackToken: 0,
    lastCopyWasAutoPaste: false,
    lastAutoPasteReason: null,
    lastAutoPasteTarget: null,
    lastCopyFailureReason: 'error',
  };
  const set = (updater) => {
    const patch = typeof updater === 'function' ? updater(state) : updater;
    state = { ...state, ...patch };
  };

  pushCopyFeedback(set, {
    itemId: 'item-1',
    source: 'history',
    autoPaste: false,
    autoPasteReason: 'target_elevated_uipi',
    autoPasteTarget: 'powershell.exe',
    clearAfterMs: 0,
  });
  assert.equal(state.copiedItemId, 'item-1');
  assert.equal(state.lastCopyWasAutoPaste, false);
  assert.equal(state.lastAutoPasteReason, 'target_elevated_uipi');
  assert.equal(state.lastAutoPasteTarget, 'powershell.exe');
  assert.equal(state.lastCopyFailureReason, null);

  pushCopyFeedback(set, {
    itemId: 'item-2',
    source: 'collection',
    autoPaste: true,
    autoPasteReason: 'ignored-when-pasted',
    autoPasteTarget: 'ignored.exe',
    clearAfterMs: 0,
  });
  assert.equal(state.lastCopyWasAutoPaste, true);
  assert.equal(state.lastAutoPasteReason, null);
  assert.equal(state.lastAutoPasteTarget, null);

  clearCopyFeedbackTimer();
});

test('card interaction timings avoid accidental sort-mode lock during clicks/double-clicks', () => {
  assert.ok(SORT_MODE_LONG_PRESS_MS >= 300, `Expected SORT_MODE_LONG_PRESS_MS >= 300, got ${SORT_MODE_LONG_PRESS_MS}`);
  assert.ok(SORT_MODE_LONG_PRESS_MS >= PREVIEW_CLICK_DELAY_MS, 'Long press must not beat single-click preview delay');

  const clickHookSrc = readRepoFile('src/hooks/useCardClickDoubleClick.js');
  assert.equal(clickHookSrc.includes('Number(event?.detail) >= 2'), true);
});

test('all frontend entry points unify auto-paste across History, Collection, Preview, Enter, and Context Menu', () => {
  const previewSrc = readRepoFile('src/components/Panel/PreviewPanel.jsx');
  assert.equal(previewSrc.includes('handleCopyAndAutoPaste'), true);
  assert.equal(previewSrc.includes('autoPaste: autoPasteOnDoubleClick'), true);

  const previewNavSrc = readRepoFile('src/components/Panel/PreviewHeaderNav.jsx');
  assert.equal(previewNavSrc.includes('ClipboardPaste'), true);

  const ctxMenuSrc = readRepoFile('src/components/HistoryStream/HistoryContextMenu.jsx');
  assert.equal(ctxMenuSrc.includes('const canQuickPaste = enableQuickPaste;'), true);

  const kbNavSrc = readRepoFile('src/components/HistoryStream/hooks/useHistoryKeyboardNavigation.js');
  assert.equal(kbNavSrc.includes("type_ === 'image' || "), false);
  assert.equal(kbNavSrc.includes('bypassInternalSourceProtection: true'), true);

  const collIntSrc = readRepoFile('src/components/CollectionBoard/hooks/useCollectionCardInteractions.js');
  assert.equal(collIntSrc.includes("item.type_ === 'image' || item.type_ === 'file'"), false);

  const compactCardSrc = readRepoFile('src/components/HistoryStream/CompactCard.jsx');
  assert.equal(compactCardSrc.includes('badge-quick-paste'), true);
  assert.equal(compactCardSrc.includes('onQuickPaste(item)'), true);

  const collectionCardSrc = readRepoFile('src/components/CollectionBoard/CollectionCard.jsx');
  assert.equal(collectionCardSrc.includes('quick-paste'), true);
  assert.equal(collectionCardSrc.includes('onQuickPaste(item)'), true);

  // itemActions must invoke try_paste_foreground BEFORE applying React list reorder patch
  const itemActionsSrc = readRepoFile('src/store/modules/itemActions.js');
  const invokeIdx = itemActionsSrc.indexOf("await invoke('try_paste_foreground')");
  const extraStateIdx = itemActionsSrc.indexOf('extraState: buildActivityPatch || {}', invokeIdx);
  assert.ok(invokeIdx > 0 && extraStateIdx > invokeIdx);
  assert.equal(itemActionsSrc.includes('Platform not implemented, copied only'), false);
});

test('Rust backend auto-paste fixes GUI-thread focus transfer, UIPI check, Win11 shell filtering, and async touch', () => {
  const lifecycleSrc = readRepoFile('src-tauri/src/window_lifecycle.rs');
  for (const token of [
    'Windows.UI.Core.CoreWindow',
    'XamlExplorerHostIslandWindow',
    'MultitaskingViewFrame',
    'DWMWA_CLOAKED',
    'WS_EX_NOACTIVATE',
    'WS_EX_TOOLWINDOW',
    'resolve_external_paste_target',
    'GetGUIThreadInfo',
  ]) {
    assert.equal(lifecycleSrc.includes(token), true, `window_lifecycle.rs missing ${token}`);
  }

  const cmdSrc = readRepoFile('src-tauri/src/commands/clipboard_commands.rs');
  for (const token of [
    'pub struct AutoPasteResult',
    'is_process_elevated_above_self',
    'target_elevated_uipi',
    'app.run_on_main_thread',
    'restore_pinned_window_no_activate',
    'compute_paste_strategy',
    'VK_MENU_MASK_KEY',
    'foreground_mismatch',
  ]) {
    assert.equal(cmdSrc.includes(token), true, `clipboard_commands.rs missing ${token}`);
  }

  const mgrSrc = readRepoFile('src-tauri/src/core/clipboard_manager.rs');
  assert.equal(mgrSrc.includes('tokio::spawn(async move {\n                let _ = repo.touch(&item_id).await;'), true);
});
