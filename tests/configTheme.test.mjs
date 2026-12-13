import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoadConfigsAction } from '../src/store/modules/configTheme.js';
import { extractOpenableFilePaths, parseUrl } from '../src/utils/formatters.js';

function createStoreHarness(initial) {
  let state = { ...initial };
  const set = (updater) => {
    const patch = typeof updater === 'function' ? updater(state) : updater;
    state = { ...state, ...patch };
  };
  return { get: () => state, set };
}

test('loadConfigs never calls removed get_license_info and isolates per-IPC failures', async () => {
  const called = [];
  const cleared = [];
  const store = createStoreHarness({
    lockStatusLoaded: false,
    hasPassword: false,
    isLocked: true,
    aiEnabled: false,
    ocrEnabled: false,
    showFavoritesOnly: false,
    activeFilterViewId: null,
  });

  const loadConfigs = createLoadConfigsAction({
    set: store.set,
    applyAccentColor: () => {},
    clearHistorySnapshot: () => cleared.push(true),
    supportsAutoPasteOnDoubleClick: true,
    supportsCopyOnSelect: true,
    invoke: async (cmd) => {
      called.push(cmd);
      if (cmd === 'get_license_info') throw new Error('Command get_license_info not found');
      if (cmd === 'get_email_relay_config') throw new Error('transient email error');
      if (cmd === 'get_ai_config') return { enabled: true };
      if (cmd === 'get_ocr_config') return { enabled: true };
      if (cmd === 'has_lock_password') return true;
      if (cmd === 'get_general_config') {
        return {
          theme_mode: 'dark',
          accent_color: 'green',
          startup_favorites_view_enabled: true,
          auto_cleanup_enabled: true,
          cleanup_max_items: 1000,
          cleanup_max_age_days: 7,
        };
      }
      return null;
    },
  });

  const res = await loadConfigs({ applyStartupView: true });

  assert.equal(called.includes('get_license_info'), false);
  assert.equal(res.locked, true);
  assert.equal(store.get().lockStatusLoaded, true);
  assert.equal(store.get().hasPassword, true);
  assert.equal(store.get().isLocked, true);
  // While locked, integration configs (AI/OCR/Email) must NOT be fetched or exposed in store
  assert.equal(called.includes('get_ai_config'), false);
  assert.equal(called.includes('get_ocr_config'), false);
  assert.equal(called.includes('get_email_relay_config'), false);
  assert.equal(store.get().aiEnabled, false);
  assert.equal(store.get().themeMode, 'dark');
  assert.equal(store.get().showFavoritesOnly, true);
  assert.equal(cleared.length, 1);

  // When unlocked, per-IPC failures (e.g. email relay) are isolated and AI/OCR still load
  const unlockedCalled = [];
  const unlockedStore = createStoreHarness({
    lockStatusLoaded: false,
    hasPassword: false,
    isLocked: true,
    aiEnabled: false,
    ocrEnabled: false,
    showFavoritesOnly: false,
  });
  const unlockedLoadConfigs = createLoadConfigsAction({
    set: unlockedStore.set,
    get: unlockedStore.get,
    applyAccentColor: () => {},
    clearHistorySnapshot: () => {},
    supportsAutoPasteOnDoubleClick: true,
    invoke: async (cmd) => {
      unlockedCalled.push(cmd);
      if (cmd === 'get_email_relay_config') throw new Error('transient email error');
      if (cmd === 'get_ai_config') return { enabled: true };
      if (cmd === 'get_ocr_config') return { enabled: true };
      if (cmd === 'get_lock_status') return { has_password: false, is_locked: false };
      if (cmd === 'get_general_config') return { theme_mode: 'dark' };
      return null;
    },
  });
  const unlockedRes = await unlockedLoadConfigs();
  assert.equal(unlockedRes.locked, false);
  assert.equal(unlockedCalled.includes('get_ai_config'), true);
  assert.equal(unlockedStore.get().aiEnabled, true);
  assert.equal(unlockedStore.get().ocrEnabled, true);
  assert.equal(unlockedStore.get().emailRelayEnabled, false);
});

test('enabling a lock password while already unlocked does NOT self-lock the user out', async () => {
  const store = createStoreHarness({
    lockStatusLoaded: true,
    hasPassword: false,
    isLocked: false,
    aiEnabled: false,
    ocrEnabled: true,
  });

  const loadConfigs = createLoadConfigsAction({
    set: store.set,
    applyAccentColor: () => {},
    clearHistorySnapshot: () => {},
    supportsAutoPasteOnDoubleClick: true,
    supportsCopyOnSelect: true,
    invoke: async (cmd) => {
      if (cmd === 'has_lock_password') return true;
      if (cmd === 'get_general_config') return { theme_mode: 'system' };
      return null;
    },
  });

  const res = await loadConfigs();
  assert.equal(res.locked, false);
  assert.equal(store.get().hasPassword, true);
  assert.equal(store.get().isLocked, false);
});

test('formatters block UNC network paths and avoid leaking domains to Google favicons', () => {
  const paths = extractOpenableFilePaths(
    '\\\\attacker\\share\\payload.exe\n//evil/share/a.pdf\nC:\\Users\\demo\\report.pdf\n/tmp/notes.md',
  );
  assert.deepEqual(paths, ['C:\\Users\\demo\\report.pdf', '/tmp/notes.md']);

  const parsed = parseUrl('https://intranet.corp.local/secret');
  assert.equal(parsed.domain, 'intranet.corp.local');
  assert.equal(parsed.favicon, null);
});
