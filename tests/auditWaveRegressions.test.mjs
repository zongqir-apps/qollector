import test from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldIgnoreLongPressTarget,
  shouldIgnoreDragStartTarget,
} from '../src/utils/previewInteractionPolicy.js';
import { buildSearchExplain, tokenizeSearchQuery } from '../src/utils/searchExplain.js';
import { parseCurl, tokenizeShellCommand } from '../src/utils/curlParser.js';
import { getShareCache } from '../src/store/modules/shareCache.js';
import { createLoadConfigsAction } from '../src/store/modules/configTheme.js';
import { createPanelVisibilityActions } from '../src/store/modules/panelVisibilityActions.js';

class FakeElement {
  constructor({ tagName = 'DIV', role = null, className = '', parent = null } = {}) {
    this.nodeType = 1;
    this.tagName = tagName;
    this.role = role;
    this.classes = new Set(className.split(/\s+/).filter(Boolean));
    this.parentElement = parent;
  }

  matches(selector) {
    return selector.split(',').map((s) => s.trim()).some((part) => {
      if (part === '[role="button"]') return this.role === 'button';
      if (part === 'button') return this.tagName === 'BUTTON';
      if (part.startsWith('.')) return this.classes.has(part.slice(1));
      return false;
    });
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
}

test('shouldIgnoreLongPressTarget & shouldIgnoreDragStartTarget ignore card root role="button" self-hit', () => {
  const prevElement = globalThis.Element;
  globalThis.Element = FakeElement;
  try {
    const cardRoot = new FakeElement({ tagName: 'ARTICLE', role: 'button', className: 'collection-card' });
    const textSpan = new FakeElement({ tagName: 'SPAN', parent: cardRoot });
    const nestedButton = new FakeElement({ tagName: 'BUTTON', parent: cardRoot });

    assert.equal(shouldIgnoreLongPressTarget(cardRoot, cardRoot), false);
    assert.equal(shouldIgnoreLongPressTarget(textSpan, cardRoot), false);
    assert.equal(shouldIgnoreLongPressTarget(nestedButton, cardRoot), true);

    assert.equal(shouldIgnoreDragStartTarget(cardRoot, cardRoot), false);
    assert.equal(shouldIgnoreDragStartTarget(textSpan, cardRoot), false);
    assert.equal(shouldIgnoreDragStartTarget(nestedButton, cardRoot), true);
  } finally {
    if (prevElement === undefined) {
      delete globalThis.Element;
    } else {
      globalThis.Element = prevElement;
    }
  }
});

test('buildSearchExplain produces accurate non-blank snippets for multiline / indented text', () => {
  const item = {
    id: 'item-multiline-1',
    type_: 'text',
    content: '\n\n   first   line\n\t\tsecond line with   DEPLOY_KEY_TOKEN inside   \n   tail',
  };
  const explain = buildSearchExplain(item, tokenizeSearchQuery('DEPLOY_KEY_TOKEN'), (key) => key);
  assert.ok(explain, 'expected search explain result');
  assert.ok(explain.sources.includes('content'));
  assert.ok(
    explain.snippet.includes('DEPLOY_KEY_TOKEN'),
    `expected snippet to include query match, got: ${explain.snippet}`,
  );
  assert.equal(explain.highlightTerm, 'DEPLOY_KEY_TOKEN');
});

test('curlParser handles value flags, ANSI-C quoting, cmd caret escapes, scheme-less URLs, and UTF-8 -u', () => {
  const parsed = parseCurl(
    'curl -A "Mozilla/5.0" -o out.json -e https://ref.example -u "用户:密码" example.com/v1/items',
  );
  assert.ok(parsed);
  assert.equal(parsed.url, 'https://example.com/v1/items');
  assert.equal(parsed.host, 'example.com');
  assert.equal(parsed.headers.find((h) => h.name === 'User-Agent')?.value, 'Mozilla/5.0');
  assert.equal(parsed.headers.find((h) => h.name === 'Referer')?.value, 'https://ref.example');
  const auth = parsed.headers.find((h) => h.name === 'Authorization')?.value || '';
  assert.ok(auth.startsWith('Basic '));
  assert.equal(Buffer.from(auth.slice(6), 'base64').toString('utf8'), '用户:密码');

  const ansiTokens = tokenizeShellCommand("curl $'https://api.test/a\\nb' --data-raw $'{\\\"k\\\":\\\"v\\\"}'");
  assert.deepEqual(ansiTokens, ['curl', 'https://api.test/a\nb', '--data-raw', '{"k":"v"}']);

  const cmdParsed = parseCurl('curl ^"https://api.example.com/test^" -H ^"X-Mode: fast^" -d ^"^{^\\^"a^\\^":1^}^"');
  assert.ok(cmdParsed);
  assert.equal(cmdParsed.url, 'https://api.example.com/test');
  assert.equal(cmdParsed.headers.find((h) => h.name === 'X-Mode')?.value, 'fast');
  assert.equal(cmdParsed.rawBody, '{"a":1}');
  assert.equal(cmdParsed.isJsonBody, true);
});

test('getShareCache invalidates on relay_url, content_hash, or updated_at mismatch', () => {
  const future = Math.floor(Date.now() / 1000) + 3600;
  const baseItem = {
    content_hash: 'hash-v1',
    updated_at: 1000,
    metadata: JSON.stringify({
      share_cache: {
        qollect: {
          url: 'https://relay-a.example/s/123#key',
          expires_at: future,
          relay_url: 'https://relay-a.example',
          content_hash: 'hash-v1',
          updated_at: 1000,
        },
      },
    }),
  };

  assert.ok(getShareCache(baseItem, 'qollect', 'https://relay-a.example/'));
  assert.equal(getShareCache(baseItem, 'qollect', 'https://relay-b.example'), null);
  assert.equal(
    getShareCache({ ...baseItem, content_hash: 'hash-v2' }, 'qollect', 'https://relay-a.example'),
    null,
  );
  assert.equal(
    getShareCache({ ...baseItem, updated_at: 2000 }, 'qollect', 'https://relay-a.example'),
    null,
  );
});

test('loadConfigs honors authoritative get_lock_status and syncs backend language', async () => {
  let state = {
    lockStatusLoaded: false,
    hasPassword: false,
    isLocked: true,
    aiEnabled: false,
    ocrEnabled: true,
    showFavoritesOnly: false,
    activeFilterViewId: null,
  };
  const syncedLanguages = [];
  const loadConfigs = createLoadConfigsAction({
    set: (u) => {
      state = { ...state, ...(typeof u === 'function' ? u(state) : u) };
    },
    applyAccentColor: () => {},
    onLanguageSync: (lng) => syncedLanguages.push(lng),
    clearHistorySnapshot: () => {},
    supportsAutoPasteOnDoubleClick: true,
    supportsCopyOnSelect: true,
    invoke: async (cmd) => {
      if (cmd === 'get_lock_status') return { has_password: true, is_locked: false };
      if (cmd === 'get_general_config') return { theme_mode: 'dark', language: 'en-US' };
      return null;
    },
  });

  const res = await loadConfigs();
  assert.equal(res.locked, false);
  assert.equal(state.hasPassword, true);
  assert.equal(state.isLocked, false);
  assert.deepEqual(syncedLanguages, ['en-US']);
});

test('setHistoryStreamEnabled respects Mini mode guard and persist:false transient mode', () => {
  let state = {
    isMiniMode: true,
    historyStreamEnabled: true,
    workbenchPanelEnabled: true,
  };
  const actions = createPanelVisibilityActions(
    (u) => {
      state = { ...state, ...(typeof u === 'function' ? u(state) : u) };
    },
    () => state,
  );

  // Mini mode must refuse hiding history stream
  actions.setHistoryStreamEnabled(false, { persist: false });
  assert.equal(state.historyStreamEnabled, true);

  // Normal mode allows transient hiding without throwing or touching storage when persist:false
  state.isMiniMode = false;
  actions.setHistoryStreamEnabled(false, { persist: false });
  assert.equal(state.historyStreamEnabled, false);
  actions.setHistoryStreamEnabled(true, { persist: false });
  assert.equal(state.historyStreamEnabled, true);
});
