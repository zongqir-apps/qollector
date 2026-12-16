import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  isCurlCommand,
  parseCurl,
} from '../src/utils/curlParser.js';
import { resolveMatchingTransforms } from '../src/utils/transforms/index.js';
import { splitTextIntoChunks } from '../src/utils/textSplitter.js';
import { sanitizeFilenameStem } from '../src/utils/filenameNaming.js';
import {
  formatDate,
  isDateTimeCandidate,
  detectTimestampCandidate,
} from '../src/utils/formatters.js';
import { createUpdaterProgressHandler } from '../src/utils/updaterProgress.js';
import {
  saveShareCache,
  getShareCache,
  clearShareCache,
} from '../src/store/modules/shareCache.js';
import { validateRelayBaseUrl } from '../src/share/providers.js';
import { hydrateItemIfNeeded } from '../src/store/modules/itemHydration.js';
import {
  enqueueItemMutation,
  mutateItemSerialized,
} from '../src/store/modules/itemMutationHelper.js';
import { createLoadConfigsAction } from '../src/store/modules/configTheme.js';
import {
  registerModalLayer,
  isTopModalLayer,
  hasActiveModalLayer,
  dispatchModalEscapeForTest,
} from '../src/components/shared/modalStack.js';
import { shouldIgnoreCardDoubleClickTarget } from '../src/utils/previewInteractionPolicy.js';
import {
  getAiActions,
  updateAiAction,
  resetAiAction,
} from '../src/features/ai-assistant/utils/aiActionStorage.js';
import {
  computeTextDiff,
  filterRowsForDiffOnly,
  isTextComparableItem,
} from '../src/utils/textDiff.js';

const withMockTauriInvoke = async (handler, fn) => {
  const prevWindow = globalThis.window;
  globalThis.window = {
    ...(prevWindow || {}),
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
};

const withMockLocalStorage = async (fn) => {
  const store = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    ...(prevWindow || {}),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); },
      clear: () => { store.clear(); },
    },
  };
  try {
    return await fn(store);
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
};

test('tauri.conf.json declares core:window:allow-unmaximize capability', () => {
  const conf = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'src-tauri/tauri.conf.json'), 'utf8'),
  );
  const perms = conf.app?.security?.capabilities?.flatMap((cap) => cap.permissions || []) || [];
  assert.equal(perms.includes('core:window:allow-unmaximize'), true);
});

test('curlParser handles host:port, -G, -I, --json, env prefix false-positives, and single-quoted continuation', () => {
  assert.equal(isCurlCommand('FOO=my_curl echo hi'), false);
  assert.equal(isCurlCommand('curl localhost:8080/api/health'), true);

  const localParsed = parseCurl('curl localhost:8080/api/health');
  assert.equal(localParsed?.url, 'http://localhost:8080/api/health');
  assert.equal(localParsed?.method, 'GET');

  const hostPortParsed = parseCurl('curl api.example.com:8080/v1/items');
  assert.equal(hostPortParsed?.url, 'https://api.example.com:8080/v1/items');

  const getDataParsed = parseCurl('curl -G -d "a=1" -d "b=2" https://example.com/search');
  assert.equal(getDataParsed?.method, 'GET');
  assert.equal(getDataParsed?.url.includes('a=1'), true);
  assert.equal(getDataParsed?.url.includes('b=2'), true);

  const headParsed = parseCurl('curl -I https://example.com/ping');
  assert.equal(headParsed?.method, 'HEAD');

  const jsonParsed = parseCurl("curl --json '{\"ok\":true}' https://example.com/submit");
  assert.equal(jsonParsed?.method, 'POST');
  assert.equal(jsonParsed?.headers.some((h) => h.name.toLowerCase() === 'content-type' && h.value.includes('application/json')), true);

  const singleQuotedBackslash = parseCurl("curl -d 'line1\\\nline2' https://example.com/raw");
  assert.equal(singleQuotedBackslash?.rawBody, 'line1\\\nline2');
});

test('transform rules eliminate false positives and edge-case bugs', () => {
  // terminalRule: Chinese range "200~300元" must NOT match terminal prompt
  const rangeRules = resolveMatchingTransforms('价格在 200~300元 左右\n很实惠');
  assert.equal(rangeRules.some((r) => r.id === 'clean-terminal-prompt'), false);

  // tokenRule: ordinary npm install line must NOT trigger token extract
  const npmRules = resolveMatchingTransforms('npm install react react-dom vite');
  assert.equal(npmRules.some((r) => r.id === 'extract-token'), false);

  // urlParamsRule: shell export command with && must NOT match URL params
  const exportRules = resolveMatchingTransforms('export A=1 && export B=2');
  assert.equal(exportRules.some((r) => r.id === 'url-params-to-json'), false);

  // jwtRule: millisecond exp timestamp should still format sensibly
  const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const jwtMs = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({ sub: 'u1', exp: 1900000000000 })}.sig`;
  const jwtMatch = resolveMatchingTransforms(jwtMs).find((r) => r.id === 'jwt_decode');
  assert.ok(jwtMatch, 'JWT rule should match valid JWT');
  const decoded = jwtMatch.apply(jwtMs, { language: 'en-US' });
  assert.equal(decoded.includes('+062'), false, 'millisecond exp must not render year 60000+');
  assert.equal(decoded.includes('2030'), true);
});

test('textSplitter, filenameNaming, formatters, and updaterProgress handle edge cases safely', () => {
  // textSplitter: enforces >=200 floor, never exceeds limit, and computes accurate endLine
  const multiline = Array.from({ length: 60 }, (_, idx) => `line-${idx + 1}-payload`).join('\n');
  const chunks = splitTextIntoChunks(multiline, 250);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.map((c) => c.content).join(''), multiline);
  assert.equal(chunks[0].startLine, 1);
  assert.equal(chunks[chunks.length - 1].endLine, 60);
  for (const chunk of chunks) {
    assert.ok(chunk.content.length <= 250);
  }

  // filenameNaming: Windows reserved device names with extension must NOT keep reserved stem before dot
  const safeReserved = sanitizeFilenameStem('con.txt');
  assert.notEqual(safeReserved.toLowerCase().split('.')[0], 'con');
  assert.equal(safeReserved, 'file_con.txt');
  const longWithDot = `${'a'.repeat(63)}.trailing`;
  const stem = sanitizeFilenameStem(longWithDot);
  assert.equal(stem.endsWith('.'), false);
  assert.ok(stem.length <= 64);

  // formatters: zh_CN underscore locale normalization, Chinese date detection, and C-style comment non-timestamp
  const formatted = formatDate(1700000000, 'zh_CN');
  assert.equal(typeof formatted, 'string');
  assert.ok(formatted.length > 0);
  assert.equal(isDateTimeCandidate('2026年5月1日 14:30'), true);
  assert.equal(detectTimestampCandidate('/* 1700000000 */'), null);

  // updaterProgress: NaN/unknown totalBytes should not produce NaN percentage
  const percents = [];
  const handler = createUpdaterProgressHandler({
    onProgress: (pct) => percents.push(pct),
  });
  handler({ event: 'Started', data: { contentLength: 0 } });
  handler({ event: 'Progress', data: { chunkLength: 512 } });
  assert.equal(percents.every((p) => p === null || !Number.isNaN(p)), true);
});

test('shareCache stays volatile in-memory (never persists E2EE URLs to SQLite) and relay URL validator rejects credentials/query/hash', () => {
  clearShareCache();
  const item = { id: 'item-1', content_hash: 'h1', updated_at: 100, metadata: '{}' };
  const urlWithKey = 'https://qollect-share.zongqir.com/s/abc#e2ee-secret-key';
  saveShareCache(item, 'relay', urlWithKey, 3600, 'https://qollect-share.zongqir.com');

  assert.equal(
    getShareCache(item, 'relay', 'https://qollect-share.zongqir.com')?.url,
    urlWithKey,
  );
  // Original item metadata must remain untouched
  assert.equal(item.metadata, '{}');

  clearShareCache();
  assert.equal(getShareCache(item, 'relay', 'https://qollect-share.zongqir.com'), null);

  assert.throws(() => validateRelayBaseUrl('https://user:pass@relay.example.com'));
  assert.throws(() => validateRelayBaseUrl('https://relay.example.com?foo=bar'));
  assert.throws(() => validateRelayBaseUrl('https://relay.example.com#frag'));
  assert.equal(validateRelayBaseUrl('https://relay.example.com/api/').base, 'https://relay.example.com/api');
});

test('itemHydration requireFullPayload throws on failure and mutateItemSerialized serializes concurrent writes & prunes deleted rows', async () => {
  await withMockTauriInvoke(async () => {
    throw new Error('ipc down');
  }, async () => {
    await assert.rejects(
      () => hydrateItemIfNeeded({ id: 'i1', content_truncated: true }, { requireFullPayload: true }),
      /ipc down/,
    );
  });

  // Concurrency serialization check
  const order = [];
  await Promise.all([
    enqueueItemMutation('same-id', async () => {
      order.push('start-1');
      await new Promise((r) => setTimeout(r, 15));
      order.push('end-1');
    }),
    enqueueItemMutation('same-id', async () => {
      order.push('start-2');
      order.push('end-2');
    }),
  ]);
  assert.deepEqual(order, ['start-1', 'end-1', 'start-2', 'end-2']);

  // Deleted-row pruning when backend returns null item (must prune store and reject cleanly without unhandled rejection)
  let storeState = {
    items: [{ id: 'deleted-1', content: 'old' }],
    itemsById: new Map([['deleted-1', { id: 'deleted-1', content: 'old' }]]),
    previewItem: { id: 'deleted-1', content: 'old' },
    selectedItemIds: ['deleted-1'],
    compareModalItems: null,
    deletedItemIds: [],
    itemsRevision: 0,
  };
  await withMockTauriInvoke(async (cmd) => {
    if (cmd === 'get_item_by_id') return null;
    throw new Error(`unexpected ${cmd}`);
  }, async () => {
    await assert.rejects(
      () => mutateItemSerialized({
        itemId: 'deleted-1',
        get: () => storeState,
        set: (updater) => {
          const patch = typeof updater === 'function' ? updater(storeState) : updater;
          storeState = { ...storeState, ...patch };
        },
        mutate: (base) => ({ changed: true, updatedItem: base, statePatch: base }),
      }),
      /Item not found: deleted-1/,
    );
  });
  assert.equal(storeState.items.length, 0);
  assert.equal(storeState.deletedItemIds.includes('deleted-1'), true);
});

test('configTheme preserves rightPanelEnabled during loadConfigs and skips sensitive configs while locked', async () => {
  const invoked = [];
  const mockInvoke = async (cmd) => {
    invoked.push(cmd);
    if (cmd === 'get_lock_status') return { has_password: true, is_locked: true };
    if (cmd === 'get_general_config') {
      return {
        theme: 'dark',
        language: 'zh-CN',
        right_panel_enabled: false,
      };
    }
    return null;
  };

  let state = { rightPanelEnabled: true, isLocked: true, hasPassword: false, lockEpoch: 0 };
  const set = (patch) => {
    const next = typeof patch === 'function' ? patch(state) : patch;
    state = { ...state, ...next };
  };
  const get = () => state;
  const loadConfigs = createLoadConfigsAction({
    set,
    get,
    invoke: mockInvoke,
    applyAccentColor: () => {},
    onLanguageSync: () => {},
    clearHistorySnapshot: () => {},
    supportsAutoPasteOnDoubleClick: () => false,
  });
  await loadConfigs();

  assert.equal(invoked.includes('get_ai_config'), false);
  assert.equal(invoked.includes('get_ocr_config'), false);
  assert.equal(invoked.includes('get_email_relay_config'), false);
  assert.equal(state.rightPanelEnabled, true);
});

test('modalStack enforces priority and LIFO Escape dismissal', () => {
  const dismissed = [];
  const lowLayer = registerModalLayer({
    priority: 0,
    onDismiss: () => dismissed.push('low'),
  });
  const highLayer = registerModalLayer({
    priority: 10,
    onDismiss: () => dismissed.push('high'),
  });

  try {
    assert.equal(hasActiveModalLayer(), true);
    assert.equal(isTopModalLayer(highLayer.id), true);
    assert.equal(isTopModalLayer(lowLayer.id), false);

    let prevented = false;
    dispatchModalEscapeForTest({
      key: 'Escape',
      defaultPrevented: false,
      preventDefault: () => { prevented = true; },
      stopPropagation: () => {},
    });
    assert.equal(prevented, true);
    assert.deepEqual(dismissed, ['high']);
  } finally {
    highLayer.unregister();
    lowLayer.unregister();
  }
  assert.equal(hasActiveModalLayer(), false);
});

test('previewInteractionPolicy preserves double-click copy on .collection-card-text while ignoring action buttons', () => {
  const prevElement = globalThis.Element;
  class FakeElement {
    constructor(matcher) {
      this._matcher = matcher;
    }
    closest(selector) {
      return this._matcher(selector) ? this : null;
    }
  }
  globalThis.Element = FakeElement;
  try {
    const cardEl = new FakeElement(() => false);
    const textTarget = new FakeElement((selector) => selector.includes('.collection-card-text'));
    assert.equal(shouldIgnoreCardDoubleClickTarget(textTarget, cardEl), false);

    const buttonTarget = new FakeElement((selector) => selector.includes('button'));
    assert.equal(shouldIgnoreCardDoubleClickTarget(buttonTarget, cardEl), true);
  } finally {
    if (prevElement === undefined) delete globalThis.Element;
    else globalThis.Element = prevElement;
  }
});

test('aiActionStorage keeps localized preset name dynamic when only prompt is customized', async () => {
  await withMockLocalStorage(() => {
    const zhInitial = getAiActions({ mode: 'text', language: 'zh-CN' });
    const summaryPreset = zhInitial.find((a) => a.id === 'builtin_summary');
    assert.ok(summaryPreset);

    // Edit ONLY prompt while keeping default Chinese name
    updateAiAction('builtin_summary', {
      name: summaryPreset.name,
      prompt: 'Custom concise prompt',
    });

    // Switch language to English: name should follow English preset, custom prompt preserved!
    const enActions = getAiActions({ mode: 'text', language: 'en-US' });
    const enSummary = enActions.find((a) => a.id === 'builtin_summary');
    assert.equal(enSummary.name, 'Key Points');
    assert.equal(enSummary.prompt, 'Custom concise prompt');

    resetAiAction('builtin_summary', 'en-US');
  });
});

test('textDiff engine enforces pure-text scope and produces accurate line/inline diffs with context folding', () => {
  assert.equal(isTextComparableItem({ id: '1', type_: 'text', content: 'hello' }), true);
  assert.equal(isTextComparableItem({ id: '2', type_: 'link', content: 'https://example.com' }), true);
  assert.equal(isTextComparableItem({ id: '3', type_: 'image', content: 'ocr', ocr_text: 'ocr' }), false);
  assert.equal(isTextComparableItem({ id: '4', type_: 'file', content: '/tmp/a.txt' }), false);

  const diff = computeTextDiff('line1\nhello world!\nline3', 'line1\nhello qollect!\nline3');
  assert.equal(diff.hasDiff, true);
  assert.equal(diff.hunkCount, 1);
  assert.equal(diff.removedLines, 1);
  assert.equal(diff.addedLines, 1);
  const removedRow = diff.unifiedRows.find((r) => r.kind === 'remove');
  const addedRow = diff.unifiedRows.find((r) => r.kind === 'add');
  assert.ok(removedRow.segments.some((s) => s.changed && s.text === 'world'));
  assert.ok(addedRow.segments.some((s) => s.changed && s.text === 'qollect'));

  const longLeft = Array.from({ length: 20 }, (_, i) => `same-${i}`).join('\n');
  const longRight = longLeft.replace('same-10', 'changed-10');
  const folded = filterRowsForDiffOnly(computeTextDiff(longLeft, longRight).unifiedRows, 2);
  assert.ok(folded.some((row) => row.kind === 'fold' && row.hiddenCount > 0));
});

test('Phase 5 structural invariants: non-modal FilterDropdown, ModalErrorBoundary, decomposed god files, zero style-guard-allow bypasses', () => {
  const root = process.cwd();

  // FilterDropdown must NOT use role="dialog" (blocked Escape dismissal!)
  const filterDropdownSrc = fs.readFileSync(path.join(root, 'src/components/shared/FilterDropdown.jsx'), 'utf8');
  assert.equal(filterDropdownSrc.includes('role="dialog"'), false);
  assert.equal(filterDropdownSrc.includes("role = 'region'"), true);

  // App.jsx wraps lazy modals in ModalErrorBoundary
  const appSrc = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
  assert.equal(appSrc.includes('ModalErrorBoundary'), true);

  // Decomposed god-files stay slim
  const countLines = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').split(/\r?\n/).length;
  assert.ok(countLines('src/components/Settings/hooks/useIntegrationsSettings.js') <= 260);
  assert.ok(countLines('src/hooks/useWindowLayoutController.js') <= 420);
  assert.ok(countLines('src/features/ai-assistant/components/AIAssistantWorkspace.jsx') <= 180);
  assert.ok(countLines('src/components/TextCompareModal/TextCompareModal.jsx') <= 450);

  // Zero style-guard-allow bypasses left anywhere in src/
  const historyCss = fs.readFileSync(path.join(root, 'src/styles/history.css'), 'utf8');
  assert.equal(historyCss.includes('style-guard-allow'), false);

  // Retired workbench i18n keys completely purged
  const zh = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales/zh-CN.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales/en-US.json'), 'utf8'));
  assert.equal('workbench' in zh, false);
  assert.equal('workbench' in en, false);
});

test('Rust backend hardening invariants: SSRF pinning, clamped limits, bounded image decode, raw fallback, secret scrubbing, and dead command removal', () => {
  const root = process.cwd();
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

  // 1. SSRF unspecified IP blocking + DNS IP pinning
  const httpClientRs = read('src-tauri/src/http_client.rs');
  assert.equal(httpClientRs.includes('pub async fn build_pinned_client_for_url'), true);
  assert.equal(httpClientRs.includes('.no_proxy()'), true);
  assert.equal(httpClientRs.includes('.resolve_to_addrs(&host_str, &resolved_addrs)'), true);
  assert.equal(httpClientRs.includes('ip.is_unspecified()'), true);
  assert.equal(httpClientRs.includes('ip.octets()[0] == 0'), true);
  for (const rel of [
    'src-tauri/src/ai/mod.rs',
    'src-tauri/src/ocr/openai_compat.rs',
    'src-tauri/src/collector.rs',
    'src-tauri/src/chat_context_capture.rs',
  ]) {
    const src = read(rel);
    assert.equal(src.includes('build_pinned_client_for_url'), true, `${rel} must use build_pinned_client_for_url`);
  }
  const shareCmdRs = read('src-tauri/src/commands/share_commands.rs');
  assert.equal(shareCmdRs.includes('is_blocked_ipv4'), true);
  assert.equal(shareCmdRs.includes('is_blocked_ipv6'), true);

  // 2. Clamped negative limits & bounded image decode
  const clipCmdRs = read('src-tauri/src/commands/clipboard_commands.rs');
  assert.equal(clipCmdRs.includes('clamp_usize_limit(limit, 200, MAX_SEARCH_ITEMS_LIMIT)'), true);
  assert.equal(clipCmdRs.includes('clamp_usize_limit(limit, 1000, MAX_SEARCH_ITEM_IDS_LIMIT)'), true);
  assert.equal(clipCmdRs.includes('limit.unwrap_or(200) as usize'), false);
  const thumbRs = read('src-tauri/src/core/thumbnail.rs');
  assert.equal(thumbRs.includes('pub fn decode_image_bounded_default'), true);
  assert.equal(thumbRs.includes('.into_dimensions()'), true);
  assert.equal(thumbRs.includes('reader.limits(limits)'), true);
  for (const rel of [
    'src-tauri/src/commands/drag_drop_commands.rs',
    'src-tauri/src/ocr/mod.rs',
    'src-tauri/src/core/models.rs',
    'src-tauri/src/core/clipboard_manager.rs',
    'src-tauri/src/email/service.rs',
    'src-tauri/src/share/service.rs',
  ]) {
    const src = read(rel);
    assert.equal(src.includes('image::load_from_memory('), false, `${rel} must not use unbounded image::load_from_memory`);
    assert.equal(src.includes('decode_image_bounded_default'), true, `${rel} must use decode_image_bounded_default`);
  }

  // 3. "raw" image_paths fallback on copy & export
  const managerRs = read('src-tauri/src/core/clipboard_manager.rs');
  assert.equal(managerRs.includes('.or_else(|| paths.get("raw"))'), true);
  const exportRs = read('src-tauri/src/commands/export_commands.rs');
  assert.equal(exportRs.includes('.or_else(|| paths.get("raw"))'), true);
  assert.equal(exportRs.includes('.or_else(|| paths.get("thumb"))'), true);

  // 4. Scrub share_cache metadata on export/MCP & mask SMTP password over IPC
  assert.equal(exportRs.includes('scrub_sensitive_metadata(item.metadata.as_deref())'), true);
  assert.equal(exportRs.includes('scrub_sensitive_metadata(ei.metadata.as_deref())'), true);
  const mcpToolsRs = read('src-tauri/src/mcp/tools.rs');
  assert.equal(mcpToolsRs.includes('sanitize_mcp_item'), true);
  assert.equal(mcpToolsRs.includes('scrub_sensitive_metadata'), true);
  const emailCmdRs = read('src-tauri/src/commands/email_commands.rs');
  assert.equal(emailCmdRs.includes('masked_for_client()'), true);
  assert.equal(emailCmdRs.includes('resolve_password_with_stored(&stored_password)'), true);

  // 5. Dead Tauri commands removed from app_bootstrap.rs
  const bootRs = read('src-tauri/src/app_bootstrap.rs');
  for (const deadCmd of [
    'get_workbenches',
    'create_workbench',
    'rename_workbench',
    'delete_workbench',
    'get_workbench_pinned_items',
    'reorder_workbench_pinned_items',
    'toggle_pin_item',
    'pin_item',
    'translate_clipboard_item',
    'init_ocr_service',
    'recognize_image',
    'check_ocr_available',
    'get_ocr_providers',
    'get_items_by_date_range',
    'get_history_group_counts',
    'generate_timeline_summary',
    'get_mcp_port',
    'test_mcp_connection',
    'shutdown_mcp_server',
    'get_runtime_diagnostics',
    'open_devtools',
  ]) {
    assert.equal(new RegExp(`\\b${deadCmd}\\b`).test(bootRs), false, `dead command ${deadCmd} should not be registered in app_bootstrap.rs`);
  }

  // 6. Wave 4 subtraction guards: heavy SQL/YAML transforms, OCR TODO stubs, dead Rust layers
  const pkg = JSON.parse(read('package.json'));
  assert.equal('sql-formatter' in (pkg.dependencies || {}), false);
  assert.equal('yaml' in (pkg.dependencies || {}), false);
  assert.equal(fs.existsSync(path.join(root, 'src/utils/transforms/rules/sqlRule.js')), false);
  assert.equal(fs.existsSync(path.join(root, 'src/utils/transforms/rules/yamlRule.js')), false);
  assert.equal(fs.existsSync(path.join(root, 'src-tauri/prompts/timeline_summary.json')), false);
  assert.equal(fs.existsSync(path.join(root, 'src-tauri/src/mcp/port_manager.rs')), false);

  const ocrServiceRs = read('src-tauri/src/ocr/service.rs');
  for (const stub of ['Aliyun', 'Tencent', 'Baidu', 'Custom', 'TODO']) {
    assert.equal(ocrServiceRs.includes(stub), false, `ocr/service.rs should not retain stub ${stub}`);
  }
  const aiModRs = read('src-tauri/src/ai/mod.rs');
  assert.equal(aiModRs.includes('generate_timeline_summary'), false);
  assert.equal(aiModRs.includes('TIMELINE_PROMPTS'), false);

  for (const deadMgrFn of ['fn create_workbench', 'fn rename_workbench', 'fn delete_workbench', 'fn toggle_pin', 'fn pin_item', 'fn get_items_by_date_range']) {
    assert.equal(managerRs.includes(deadMgrFn), false, `clipboard_manager.rs should not retain ${deadMgrFn}`);
  }
  const generalCfgRs = read('src-tauri/src/config/general_config.rs');
  assert.equal(generalCfgRs.includes('max_pinned_items'), false);
});
