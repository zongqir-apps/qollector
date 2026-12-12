import test from 'node:test';
import assert from 'node:assert/strict';
import { splitTextIntoChunks } from '../src/utils/textSplitter.js';
import {
  buildSourceTag,
  buildTypeTag,
  getSourceApp,
  getTags,
  hasReservedTagPrefix,
  parseSystemTag,
} from '../src/utils/tagHelpers.js';
import { getCardTagPreviewLimit } from '../src/utils/cardDensity.js';
import { createUpdaterProgressHandler } from '../src/utils/updaterProgress.js';

test('splitTextIntoChunks preserves every character losslessly across multi-chunk Chinese and code text', () => {
  const lines = Array.from({ length: 120 }, (_, i) => `第 ${i + 1} 行：const value_${i} = "测试分卷边界内容";`);
  const text = lines.join('\n');
  const chunks = splitTextIntoChunks(text, 500);

  assert.ok(chunks.length > 2);
  assert.equal(chunks.map((c) => c.content).join(''), text);
  chunks.forEach((chunk, idx) => {
    assert.equal(chunk.index, idx + 1);
    assert.equal(chunk.total, chunks.length);
    assert.equal(chunk.charCount, chunk.content.length);
    assert.ok(chunk.charCount <= 500);
  });
});

test('splitTextIntoChunks handles empty and short inputs cleanly', () => {
  assert.deepEqual(splitTextIntoChunks(''), []);
  const single = splitTextIntoChunks('hello\nworld', 500);
  assert.equal(single.length, 1);
  assert.equal(single[0].startLine, 1);
  assert.equal(single[0].endLine, 2);
});

test('tagHelpers parses system tags, strips .exe suffix, and detects reserved prefixes', () => {
  assert.equal(getSourceApp(JSON.stringify({ source_app: 'Code.exe' })), 'Code');
  assert.equal(getSourceApp('invalid-json'), 'Unknown');

  assert.deepEqual(parseSystemTag('AI:翻译'), { kind: 'ai', displayText: '翻译' });
  assert.deepEqual(parseSystemTag('来源:Chrome'), { kind: 'source', displayText: 'Chrome' });
  assert.deepEqual(parseSystemTag('Type:image'), { kind: 'type', displayText: 'image' });
  assert.deepEqual(parseSystemTag('重要'), { kind: 'user', displayText: '重要' });

  assert.equal(hasReservedTagPrefix('AI:summary'), true);
  assert.equal(hasReservedTagPrefix('来源:WeChat'), true);
  assert.equal(hasReservedTagPrefix('普通标签'), false);

  assert.equal(buildSourceTag('Chrome'), 'Source:Chrome');
  assert.equal(buildSourceTag('Unknown'), null);
  assert.equal(buildTypeTag('link'), 'Type:link');

  assert.deepEqual(getTags('["work","urgent"]'), ['work', 'urgent']);
  assert.deepEqual(getTags('null'), []);
  assert.deepEqual(getTags('123'), []);
  assert.deepEqual(getTags('{"a":1}'), []);
  assert.deepEqual(getTags('invalid'), []);
  assert.deepEqual(getTags(['already', 'array']), ['already', 'array']);
});

test('cardDensity applies consistent limits across history, collection, workbench and mini mode', () => {
  assert.equal(getCardTagPreviewLimit('history', { isMiniMode: false }), 3);
  assert.equal(getCardTagPreviewLimit('history', { isMiniMode: true }), 2);
  assert.equal(getCardTagPreviewLimit('collection', { isMiniMode: false, isListMode: false }), 3);
  assert.equal(getCardTagPreviewLimit('collection', { isMiniMode: false, isListMode: true }), 2);
  assert.equal(getCardTagPreviewLimit('collection', { isMiniMode: true }), 2);
  assert.equal(getCardTagPreviewLimit('workbench', { isMiniMode: true }), 2);
});

test('updaterProgress clamps percentage to 100 and invokes lifecycle hooks in order', () => {
  const events = [];
  const handler = createUpdaterProgressHandler({
    onDownloadStart: (info) => events.push(['start', info]),
    onDownloadProgress: (info) => events.push(['progress', info.percent]),
    onInstalling: () => events.push(['installing']),
  });

  handler({ event: 'Started', data: { contentLength: 100 } });
  handler({ event: 'Progress', data: { chunkLength: 40 } });
  handler({ event: 'Progress', data: { chunkLength: 80 } });
  handler({ event: 'Finished' });

  assert.deepEqual(events, [
    ['start', { totalBytes: 100 }],
    ['progress', 40],
    ['progress', 100],
    ['progress', 100],
    ['installing'],
  ]);
});
