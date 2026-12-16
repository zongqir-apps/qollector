import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInlineDiff,
  computeTextDiff,
  filterRowsForDiffOnly,
  isTextComparableItem,
  MAX_DIFF_CHARS,
} from '../src/utils/textDiff.js';
import { createPanelActions } from '../src/store/modules/panelActions.js';

test('isTextComparableItem accepts plain text/code/link items and rejects image/file/empty items', () => {
  assert.equal(isTextComparableItem({ id: 't1', type_: 'text', content: 'hello' }), true);
  assert.equal(isTextComparableItem({ id: 't2', type_: 'link', content: 'https://qollect.dev' }), true);
  assert.equal(isTextComparableItem({ id: 't3', type_: 'code', content: 'const x = 1;' }), true);
  assert.equal(isTextComparableItem({ id: 'i1', type_: 'image', content: 'ocr text', ocr_text: 'ocr text' }), false);
  assert.equal(isTextComparableItem({ id: 'f1', type_: 'file', content: '/tmp/a.txt' }), false);
  assert.equal(isTextComparableItem({ id: 'e1', type_: 'text', content: '' }), false);
  assert.equal(isTextComparableItem(null), false);
});

test('computeInlineDiff pinpoints Chinese characters and English words accurately', () => {
  const zh = computeInlineDiff('今天天气不错，适合出门', '今天天气非常好，适合出门');
  assert.deepEqual(
    zh.leftSegments.filter((s) => s.changed).map((s) => s.text),
    ['不错'],
  );
  assert.deepEqual(
    zh.rightSegments.filter((s) => s.changed).map((s) => s.text),
    ['非常好'],
  );

  const code = computeInlineDiff('const timeout = 3000;', 'const timeout = 5000;');
  assert.deepEqual(
    code.leftSegments.filter((s) => s.changed).map((s) => s.text),
    ['3000'],
  );
  assert.deepEqual(
    code.rightSegments.filter((s) => s.changed).map((s) => s.text),
    ['5000'],
  );

  // Completely unrelated lines (<30% similarity) suppress noisy inline marks
  const unrelated = computeInlineDiff('欢迎体验 Qollect 跨平台剪贴板', 'Playwright 速记冒烟验证条目');
  assert.equal(unrelated.leftSegments, null);
  assert.equal(unrelated.rightSegments, null);
});

test('computeTextDiff isolates distant hunks without highlighting untouched middle lines', () => {
  const leftLines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
  const rightLines = [...leftLines];
  rightLines[0] = 'line 1 edited';
  rightLines[19] = 'line 20 edited';

  const diff = computeTextDiff(leftLines.join('\n'), rightLines.join('\n'));
  assert.equal(diff.hasDiff, true);
  assert.equal(diff.hunkCount, 2);
  assert.equal(diff.removedLines, 2);
  assert.equal(diff.addedLines, 2);
  assert.equal(diff.unifiedRows.filter((r) => r.kind === 'equal').length, 18);

  const folded = filterRowsForDiffOnly(diff.unifiedRows, 2);
  const foldMarker = folded.find((r) => r.kind === 'fold');
  assert.ok(foldMarker);
  assert.equal(foldMarker.hiddenCount, 14);
});

test('computeTextDiff clamps oversized payloads safely beyond MAX_DIFF_CHARS', () => {
  const bigA = 'a'.repeat(MAX_DIFF_CHARS + 500);
  const bigB = `${'a'.repeat(10)}b${'a'.repeat(MAX_DIFF_CHARS + 500)}`;
  const diff = computeTextDiff(bigA, bigB);
  assert.equal(diff.truncated, true);
  assert.equal(diff.hasDiff, true);
});

test('panelActions openCompareModal rejects non-text items and swaps text pairs cleanly', () => {
  let state = {
    lockEpoch: 1,
    compareModalItems: null,
  };
  const actions = createPanelActions(
    (u) => {
      state = { ...state, ...(typeof u === 'function' ? u(state) : u) };
    },
    () => state,
  );

  const img = { id: 'img-1', type_: 'image', content: 'ocr' };
  const file = { id: 'file-1', type_: 'file', content: '/tmp/a.txt' };
  const textA = { id: 'txt-1', type_: 'text', content: 'alpha' };
  const textB = { id: 'txt-2', type_: 'text', content: 'beta' };

  assert.equal(actions.openCompareModal([img, file]), false);
  assert.equal(state.compareModalItems, null);

  assert.equal(actions.openCompareModal([textA, img]), false);
  assert.equal(state.compareModalItems, null);

  assert.equal(actions.openCompareModal([textA, textB]), true);
  assert.deepEqual(state.compareModalItems.map((i) => i.id), ['txt-1', 'txt-2']);

  actions.swapCompareModalItems();
  assert.deepEqual(state.compareModalItems.map((i) => i.id), ['txt-2', 'txt-1']);

  actions.closeCompareModal();
  assert.equal(state.compareModalItems, null);
});
