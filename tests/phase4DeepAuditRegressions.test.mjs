import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createLoadConfigsAction } from '../src/store/modules/configTheme.js';
import { createRuntimeActions } from '../src/store/modules/runtimeActions.js';
import { applyItemDeletionToState, applyItemPatchToState } from '../src/store/modules/itemPatchHelper.js';
import { buildItemDerivations } from '../src/store/modules/itemsIndex.js';
import { getTags } from '../src/utils/tagHelpers.js';
import { getImageOriginal, getImageThumbnail } from '../src/utils/imageHelpers.js';
import { formatDate, formatHistoryCardTime, getFileName } from '../src/utils/formatters.js';
import { resolveMatchingTransforms } from '../src/utils/transforms/index.js';
import { safeJwtDecode } from '../src/utils/transforms/rules/jwtRule.js';
import { getAiActions } from '../src/features/ai-assistant/utils/aiActionStorage.js';
import { QUICK_NOTE_DRAFT_STORAGE_KEY } from '../src/constants/storageKeys.js';
import { createSerializedGeneralConfigPatcher } from '../src/components/Settings/hooks/generalConfigPatcherCore.js';

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); },
    has: (k) => store.has(k),
  };
}

function walkFiles(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

test('loadConfigs fail-closes on lockEpoch bump and never unlocks without allowUnlock', async () => {
  let state = {
    lockEpoch: 0,
    lockStatusLoaded: false,
    hasPassword: false,
    isLocked: false,
    showFavoritesOnly: false,
  };
  const set = (updater) => {
    const patch = typeof updater === 'function' ? updater(state) : updater;
    state = { ...state, ...patch };
  };
  const get = () => state;

  let resolveLockProbe;
  const loadConfigs = createLoadConfigsAction({
    set,
    get,
    invoke: (cmd) => {
      if (cmd === 'get_lock_status') {
        return new Promise((resolve) => {
          resolveLockProbe = resolve;
        });
      }
      return Promise.resolve(null);
    },
    applyAccentColor: () => {},
    onLanguageSync: () => {},
    clearHistorySnapshot: () => {},
    supportsAutoPasteOnDoubleClick: () => false,
    supportsCopyOnSelect: () => false,
  });

  // 1. Start loadConfigs while unlocked, then lock the app mid-flight (bumping lockEpoch).
  const inFlight = loadConfigs();
  await Promise.resolve();
  state = { ...state, isLocked: true, hasPassword: true, lockStatusLoaded: true, lockEpoch: state.lockEpoch + 1 };
  resolveLockProbe({ has_password: true, is_locked: false });
  const staleRes = await inFlight;
  assert.equal(staleRes.locked, true);
  assert.equal(staleRes.stale, true);
  assert.equal(state.isLocked, true);

  // 2. Background refresh while already locked cannot unlock without allowUnlock: true.
  const lockedBgLoad = createLoadConfigsAction({
    set,
    get,
    invoke: async (cmd) => (cmd === 'get_lock_status' ? { has_password: true, is_locked: false } : null),
    applyAccentColor: () => {},
    onLanguageSync: () => {},
    clearHistorySnapshot: () => {},
    supportsAutoPasteOnDoubleClick: () => false,
    supportsCopyOnSelect: () => false,
  });
  const bgRes = await lockedBgLoad();
  assert.equal(bgRes.locked, true);
  assert.equal(state.isLocked, true);

  // 3. Explicit unlock flow (`allowUnlock: true`) unlocks when backend confirms unlocked.
  const unlockRes = await lockedBgLoad({ allowUnlock: true });
  assert.equal(unlockRes.locked, false);
  assert.equal(state.isLocked, false);
});

test('resetClipboardDataState preserves lock/integrations/custom AI prompts while resetRuntimeStateAfterDataReset wipes all', () => {
  const prevStorage = globalThis.localStorage;
  const mockStorage = createMemoryStorage({
    qollect_ai_custom_actions_v3: '[{"id":"custom_1","name":"Test","prompt":"Do"}]',
    qollect_ai_preset_overrides_v3: '{"builtin_summary":{"name":"Mine","prompt":"Short"}}',
    [QUICK_NOTE_DRAFT_STORAGE_KEY]: 'draft secret',
  });
  globalThis.localStorage = mockStorage;

  try {
    let closeShareCalled = 0;
    let state = {
      items: [{ id: '1', content: 'hello' }],
      ...buildItemDerivations([{ id: '1', content: 'hello' }]),
      itemsRevision: 3,
      hasPassword: true,
      isLocked: false,
      lockEpoch: 2,
      aiEnabled: true,
      ocrEnabled: true,
      emailRelayEnabled: true,
      emailRelayConfig: { from_address: 'a@b.com' },
      selectedTags: ['work'],
      collectionSelectedTags: ['fav'],
      searchQuery: 'secret',
      collectionSearchQuery: 'fav-secret',
      previewItem: { id: '1' },
      editingItem: { id: '1' },
      showEditModal: true,
      shareModalItem: { id: '1' },
      shareLoading: true,
      closeShareModal: () => { closeShareCalled += 1; },
    };
    const set = (updater) => {
      const patch = typeof updater === 'function' ? updater(state) : updater;
      state = { ...state, ...patch };
    };
    const actions = createRuntimeActions(set, () => {}, () => state);

    // 1. Settings -> Clear All Data (`resetClipboardDataState`)
    actions.resetClipboardDataState();
    assert.equal(closeShareCalled, 1);
    assert.equal(state.items.length, 0);
    assert.equal(state.previewItem, null);
    assert.equal(state.editingItem, null);
    assert.equal(state.showEditModal, false);
    assert.equal(state.shareModalItem, null);
    assert.equal(state.shareLoading, false);
    assert.deepEqual(state.selectedTags, []);
    assert.deepEqual(state.collectionSelectedTags, []);
    assert.equal(state.searchQuery, '');
    assert.equal(state.collectionSearchQuery, '');
    // Preserved user settings & security state:
    assert.equal(state.hasPassword, true);
    assert.equal(state.aiEnabled, true);
    assert.equal(state.ocrEnabled, true);
    assert.equal(state.emailRelayEnabled, true);
    assert.deepEqual(state.emailRelayConfig, { from_address: 'a@b.com' });
    assert.equal(mockStorage.has('qollect_ai_custom_actions_v3'), true);
    assert.equal(mockStorage.has('qollect_ai_preset_overrides_v3'), true);
    assert.equal(mockStorage.has(QUICK_NOTE_DRAFT_STORAGE_KEY), false);

    // 2. LockScreen -> Forgot Password full reset (`resetRuntimeStateAfterDataReset`)
    actions.resetRuntimeStateAfterDataReset();
    assert.equal(closeShareCalled, 2);
    assert.equal(state.hasPassword, false);
    assert.equal(state.isLocked, false);
    assert.equal(state.lockEpoch, 3);
    assert.equal(state.aiEnabled, false);
    assert.equal(state.ocrEnabled, false);
    assert.equal(state.emailRelayEnabled, false);
    assert.equal(state.emailRelayConfig, null);
    assert.equal(mockStorage.has('qollect_ai_custom_actions_v3'), false);
    assert.equal(mockStorage.has('qollect_ai_preset_overrides_v3'), false);
  } finally {
    if (prevStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = prevStorage;
    }
  }
});

test('applyItemDeletionToState and applyItemPatchToState reconcile preview, compare, edit, share, note, and tag targets', () => {
  const itemA = { id: 'a', content: 'A', tags: '[]', is_favorite: true };
  const itemB = { id: 'b', content: 'B', tags: '[]', is_favorite: false };
  const state = {
    items: [itemA, itemB],
    ...buildItemDerivations([itemA, itemB]),
    itemsRevision: 1,
    panelMode: 'compare',
    previewItem: itemA,
    previewReturnMode: 'compare',
    compareItemIds: ['a', 'b'],
    compareCandidateIds: ['a', 'b'],
    compareSourceItems: [itemA, itemB],
    selectedItemIds: ['a', 'b'],
    editingItem: itemA,
    showEditModal: true,
    editModalInitialFocus: 'note',
    shareModalItem: itemA,
    shareResult: { url: 'https://example.com' },
    sharePendingConfirm: true,
    sharePendingData: { bytes: 12 },
    editingNoteId: 'a',
    editNote: 'draft note',
    addingTagItemId: 'a',
    newTagInput: 'draft tag',
    deletedItemIds: [],
  };

  // Patch updates shareModalItem atomically too
  const patchedState = { ...state, ...applyItemPatchToState(state, 'a', { content: 'A2' }) };
  assert.equal(patchedState.shareModalItem.content, 'A2');

  // Deleting itemA clears every modal, editor, selection, and exits broken compare pair
  const deletedPatch = applyItemDeletionToState(patchedState, ['a']);
  assert.deepEqual(deletedPatch.items.map((i) => i.id), ['b']);
  assert.equal(deletedPatch.previewItem, null);
  assert.equal(deletedPatch.panelMode, 'idle');
  assert.deepEqual(deletedPatch.compareItemIds, []);
  assert.deepEqual(deletedPatch.compareCandidateIds, []);
  assert.deepEqual(deletedPatch.compareSourceItems, []);
  assert.deepEqual(deletedPatch.selectedItemIds, ['b']);
  assert.equal(deletedPatch.editingItem, null);
  assert.equal(deletedPatch.showEditModal, false);
  assert.equal(deletedPatch.shareModalItem, null);
  assert.equal(deletedPatch.editingNoteId, null);
  assert.equal(deletedPatch.addingTagItemId, null);
  assert.deepEqual(deletedPatch.deletedItemIds, ['a']);
});

test('defensive utility hardening: malformed tags/images/timestamps, huge transforms, JWT & AI preset localization', () => {
  // 1. Non-string tags safely filtered
  assert.deepEqual(getTags('[null, 123, {"a":1}, "valid", "  "]'), ['valid']);

  // 2. Malformed JSON image_paths return empty string instead of broken asset URL
  assert.equal(getImageThumbnail('{invalid-json'), '');
  assert.equal(getImageOriginal('[broken'), '');

  // 3. Invalid timestamps & non-string file paths never throw or emit NaN
  assert.equal(getFileName(null), '');
  assert.equal(getFileName(12345), '');
  assert.equal(formatDate(NaN, 'zh-CN'), '');
  assert.equal(formatHistoryCardTime(NaN, 'en-US'), '');

  // 4. Oversized payloads (>200KB) short-circuit transform scanning
  const hugePayload = 'https://example.com/' + 'a'.repeat(210_000);
  assert.deepEqual(resolveMatchingTransforms(hugePayload), []);

  // 5. JWT decoder respects language
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  const sampleJwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: '1', exp: futureExp })}.sig`;
  const decodedEn = JSON.parse(safeJwtDecode(sampleJwt, 'en-US'));
  const decodedZh = JSON.parse(safeJwtDecode(sampleJwt, 'zh-CN'));
  assert.equal(decodedEn._meta.status.includes('remaining'), true);
  assert.equal(decodedZh._meta.status.includes('剩余'), true);

  // 6. AI presets localize cleanly between zh-CN and en-US
  const enActions = getAiActions({ mode: 'text', language: 'en-US' });
  const zhActions = getAiActions({ mode: 'text', language: 'zh-CN' });
  assert.equal(enActions[0].name, 'Key Points');
  assert.equal(zhActions[0].name, '核心要点');
});

test('createSerializedGeneralConfigPatcher blocks pre-hydration writes and supports flush()', async () => {
  let ready = false;
  let config = { history_tag_shortcut_enabled: true };
  const saved = [];

  const patch = createSerializedGeneralConfigPatcher({
    getCurrentConfig: () => config,
    setConfigState: (next) => { config = next; },
    isReady: () => ready,
    invokeSave: async (payload) => {
      await new Promise((r) => setTimeout(r, 15));
      saved.push({ ...payload });
    },
  });

  // Before hydration completes: blocked without touching backend
  const blockedRes = await patch({ history_tag_shortcut_enabled: false });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.skipped, true);
  assert.equal(saved.length, 0);

  // After hydration completes: write succeeds and flush() waits until persisted
  ready = true;
  const writePromise = patch({ history_tag_shortcut_enabled: false });
  await patch.flush();
  const okRes = await writePromise;
  assert.equal(okRes.ok, true);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].history_tag_shortcut_enabled, false);
});

test('CSS integrity gate: zero undefined custom properties and zero missing @keyframes across src/', () => {
  const root = process.cwd();
  const cssFiles = walkFiles(path.join(root, 'src'), ['.css']);
  const jsFiles = walkFiles(path.join(root, 'src'), ['.js', '.jsx']);

  const definedVars = new Set();
  const definedKeyframes = new Set();
  for (const file of cssFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) definedVars.add(m[1]);
    for (const m of content.matchAll(/@keyframes\s+([a-zA-Z0-9_-]+)/g)) definedKeyframes.add(m[1]);
  }
  for (const file of jsFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(/['"](--[a-zA-Z0-9_-]+)['"]\s*[,:]/g)) definedVars.add(m[1]);
    for (const m of content.matchAll(/setProperty\(\s*['"](--[a-zA-Z0-9_-]+)['"]/g)) definedVars.add(m[1]);
  }

  const undefinedVars = [];
  for (const file of [...cssFiles, ...jsFiles]) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*(,|\))/g)) {
      if (!definedVars.has(m[1]) && m[2] !== ',') {
        undefinedVars.push(`${m[1]} in ${path.relative(root, file)}`);
      }
    }
  }
  assert.deepEqual(undefinedVars, []);

  const reservedAnim = new Set([
    'none', 'initial', 'inherit', 'unset', 'revert',
    'ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out',
    'infinite', 'alternate', 'forwards', 'backwards', 'both',
    'normal', 'reverse', 'running', 'paused', 'steps', 'cubic-bezier',
  ]);
  const missingKeyframes = [];
  for (const file of cssFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(/animation(?:-name)?\s*:\s*([^;{}]+);/g)) {
      const val = m[1].trim();
      if (val === 'none' || val.startsWith('var(')) continue;
      for (const part of val.split(',')) {
        const tokens = part.trim().split(/\s+/);
        const nameToken = tokens.find((tok) => /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(tok) && !reservedAnim.has(tok));
        if (nameToken && !definedKeyframes.has(nameToken)) {
          missingKeyframes.push(`${nameToken} in ${path.relative(root, file)}`);
        }
      }
    }
  }
  assert.deepEqual(missingKeyframes, []);

  // Light mode (:root) code block contrast regression guard
  const themeCss = fs.readFileSync(path.join(root, 'src/styles/theme.css'), 'utf8');
  const darkThemeIdx = themeCss.indexOf('.dark-mode {');
  assert.ok(darkThemeIdx > 0);
  const lightBlock = themeCss.slice(0, darkThemeIdx);
  assert.equal(lightBlock.includes('--code-block-bg: rgba(246, 248, 250'), true);
  assert.equal(lightBlock.includes('--code-block-bg: rgba(22, 24, 31'), false);
});

test('i18n completeness gate: 100% zh-CN / en-US key & interpolation parity and zero missing static t() keys', () => {
  const root = process.cwd();
  const zh = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales/zh-CN.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales/en-US.json'), 'utf8'));

  const flatten = (obj, prefix = '', out = {}) => {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
      else out[key] = v;
    }
    return out;
  };
  const fZh = flatten(zh);
  const fEn = flatten(en);

  assert.deepEqual(Object.keys(fZh).filter((k) => !(k in fEn)), []);
  assert.deepEqual(Object.keys(fEn).filter((k) => !(k in fZh)), []);

  const interpMismatches = [];
  for (const key of Object.keys(fZh)) {
    const pZh = [...String(fZh[key]).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(',');
    const pEn = [...String(fEn[key]).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(',');
    if (pZh !== pEn) interpMismatches.push(`${key}: zh=[${pZh}] en=[${pEn}]`);
  }
  assert.deepEqual(interpMismatches, []);

  const jsFiles = walkFiles(path.join(root, 'src'), ['.js', '.jsx']);
  const missingCalls = [];
  const callRe = /\bt\(\s*['"]([a-zA-Z0-9_.-]+)['"]/g;
  for (const file of jsFiles) {
    const content = fs.readFileSync(file, 'utf8');
    let m;
    while ((m = callRe.exec(content)) !== null) {
      const key = m[1];
      if (!key.includes('.')) continue;
      if (!(key in fZh) || !(key in fEn)) {
        missingCalls.push(`${key} in ${path.relative(root, file)}`);
      }
    }
  }
  assert.deepEqual(missingCalls, []);
});

test('P0/P1 structural regression guards: ImageLightbox portal, modal Escape, Digit2 shortcut, ComparePanel cleanup', () => {
  const root = process.cwd();
  const lightboxSrc = fs.readFileSync(path.join(root, 'src/components/ImageLightbox/ImageLightbox.jsx'), 'utf8');
  assert.equal(lightboxSrc.includes('createPortal'), true);
  assert.equal(lightboxSrc.includes('getOverlayPortalTarget()'), true);

  const shortcutOverlaySrc = fs.readFileSync(path.join(root, 'src/components/ShortcutHelpOverlay.jsx'), 'utf8');
  assert.equal(shortcutOverlaySrc.includes('allowInModal: true'), true);

  const releaseModalSrc = fs.readFileSync(path.join(root, 'src/components/ReleaseNotesModal.jsx'), 'utf8');
  assert.equal(releaseModalSrc.includes('allowInModal: true'), true);

  const compareActionsSrc = fs.readFileSync(path.join(root, 'src/components/HistoryStream/hooks/useHistoryCompareActions.js'), 'utf8');
  assert.equal(compareActionsSrc.includes("event.code === 'Digit2'"), true);

  const comparePanelSrc = fs.readFileSync(path.join(root, 'src/components/Panel/ComparePanel.jsx'), 'utf8');
  assert.equal(comparePanelSrc.includes('useEscapeDismiss'), true);
  assert.equal(comparePanelSrc.includes('workbench.backToWorkbench'), false);
});
