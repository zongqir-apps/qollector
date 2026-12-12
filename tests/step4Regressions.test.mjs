import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFavoriteItemIds,
  buildPinnedItemIdsByWorkbench,
  parsePositiveOrder,
} from '../src/store/modules/itemsIndex.js';
import {
  parseCurl,
  formatAsCleanCurl,
  generateFetchCode,
  generatePythonCode,
} from '../src/utils/curlParser.js';
import { safeFormatSql } from '../src/utils/transforms/rules/sqlRule.js';
import { parseQueryToJson } from '../src/utils/transforms/rules/urlParamsRule.js';
import { safeUnescape } from '../src/utils/transforms/rules/unescapeRule.js';
import { parseTsvToMarkdown } from '../src/utils/transforms/rules/tsvToMarkdownRule.js';
import { urlRule } from '../src/utils/transforms/rules/urlRule.js';
import { convertJsObjectToJson } from '../src/utils/transforms/rules/jsToJsonRule.js';
import { getContentPreview } from '../src/utils/formatters.js';
import { splitTextIntoChunks } from '../src/utils/textSplitter.js';
import {
  clearCodeDetectionCache,
  detectAndUpdateCodeLanguage,
} from '../src/services/codeDetectionService.js';

test('itemsIndex places null/0 favorite_order and pin_order AFTER positive orders', () => {
  assert.ok(Number.isNaN(parsePositiveOrder(null)));
  assert.ok(Number.isNaN(parsePositiveOrder(undefined)));
  assert.ok(Number.isNaN(parsePositiveOrder(0)));
  assert.ok(Number.isNaN(parsePositiveOrder('')));
  assert.equal(parsePositiveOrder(1), 1);

  const favItems = [
    { id: 'unord-new', is_favorite: true, favorite_order: null, updated_at: 9999 },
    { id: 'ord-2', is_favorite: true, favorite_order: 2, updated_at: 100 },
    { id: 'ord-1', is_favorite: true, favorite_order: 1, updated_at: 50 },
    { id: 'zero-order', is_favorite: true, favorite_order: 0, updated_at: 5000 },
  ];
  assert.deepEqual(buildFavoriteItemIds(favItems), ['ord-1', 'ord-2', 'unord-new', 'zero-order']);

  const pinItems = [
    { id: 'p-null', is_pinned: true, pin_order: null, workbench_id: 'default', pinned_at: 9000 },
    { id: 'p-2', is_pinned: true, pin_order: 2, workbench_id: 'default', pinned_at: 10 },
    { id: 'p-1', is_pinned: true, pin_order: 1, workbench_id: 'default', pinned_at: 5 },
  ];
  const byWb = buildPinnedItemIdsByWorkbench(pinItems);
  assert.deepEqual(byWb.get('default'), ['p-1', 'p-2', 'p-null']);
});

test('curlParser preserves -b cookies in headers, escapes single quotes, and emits valid Python literals', () => {
  const cmd = String.raw`curl -X POST "https://api.example.com/v1/test" -b "sid=abc; theme=dark" -H "X-Note: it's ok" -d '{"ok":true,"fail":false,"empty":null,"note":"it'\''s"}'`;
  const parsed = parseCurl(cmd);
  assert.ok(parsed);
  assert.equal(parsed.cookie, 'sid=abc; theme=dark');
  assert.ok(parsed.headers.some((h) => h.name === 'Cookie' && h.value === 'sid=abc; theme=dark'));

  const cleanCurl = formatAsCleanCurl(parsed);
  assert.ok(cleanCurl.includes(`-H 'Cookie: sid=abc; theme=dark'`));
  assert.ok(cleanCurl.includes(`it'\\''s`));

  const fetchCode = generateFetchCode(parsed);
  assert.ok(fetchCode.includes('"Cookie": "sid=abc; theme=dark"'));

  const pyCode = generatePythonCode(parsed);
  assert.ok(pyCode.includes('"ok": True'));
  assert.ok(pyCode.includes('"fail": False'));
  assert.ok(pyCode.includes('"empty": None'));
  assert.ok(!pyCode.includes(': true'));
  assert.ok(!pyCode.includes(': false'));
  assert.ok(!pyCode.includes(': null'));
});

test('sqlRule avoids English prose false positives while formatting real SQL', () => {
  assert.equal(safeFormatSql('Please send the report from yesterday to the team'), null);
  assert.equal(safeFormatSql('Update from the engineering team about next week'), null);
  assert.equal(safeFormatSql('With limit of 50 items per page'), null);

  const formatted = safeFormatSql('select id, name from users where active = 1 order by id desc');
  assert.ok(formatted);
  assert.ok(formatted.includes('SELECT'));
  assert.ok(formatted.includes('FROM'));
});

test('urlParamsRule preserves repeated keys, large Snowflake IDs, and blocks prototype keys', () => {
  const parsed = JSON.parse(
    parseQueryToJson('https://example.com/list?tag=a&tag=b&order_id=1234567890123456789&page=2&ok=true&__proto__=polluted'),
  );
  assert.deepEqual(parsed.tag, ['a', 'b']);
  assert.equal(parsed.order_id, '1234567890123456789');
  assert.equal(parsed.page, 2);
  assert.equal(parsed.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, '__proto__'), false);
  assert.equal(parseQueryToJson('What is this? a=1&b=2'), null);
});

test('unescapeRule handles escaped backslashes before n without creating newlines', () => {
  assert.equal(safeUnescape('C:\\\\new\\\\test\\\\file.txt'), 'C:\\new\\test\\file.txt');
  assert.equal(safeUnescape('"C:\\\\new\\\\test"'), 'C:\\new\\test');
  const unescapedJson = safeUnescape('"{\\"a\\": 1, \\"b\\": \\"ok\\"}"');
  assert.deepEqual(JSON.parse(unescapedJson), { a: 1, b: 'ok' });
});

test('tsvToMarkdownRule preserves leading/trailing empty cells and escapes pipes', () => {
  const tsv = '\tName\tDesc\t\n\tAlice\tA | B\t';
  const md = parseTsvToMarkdown(tsv);
  assert.ok(md);
  const rows = md.split('\n');
  assert.equal(rows.length, 3);
  assert.equal(rows[0], '|  | Name | Desc |  |');
  assert.equal(rows[2], '|  | Alice | A \\| B |  |');
});

test('urlRule decodes multi-byte UTF-8 runs even alongside stray percent characters', () => {
  const mixed = 'https://example.com/search?q=%E4%B8%AD%E6%96%87&discount=100%';
  assert.equal(urlRule.match(mixed), true);
  assert.equal(urlRule.apply(mixed), 'https://example.com/search?q=中文&discount=100%');
});

test('jsToJsonRule converts single-quoted strings and bare keys without mutating string contents', () => {
  const jsObj = "{ msg: 'it\\'s \"fine\"', note: \"hello, foo: bar\", list: [1, 2,], }";
  const converted = convertJsObjectToJson(jsObj);
  assert.ok(converted);
  assert.deepEqual(JSON.parse(converted), {
    msg: 'it\'s "fine"',
    note: 'hello, foo: bar',
    list: [1, 2],
  });
});

test('getContentPreview honors explicit maxLength below 50KB render threshold', () => {
  const text = 'x'.repeat(5000);
  assert.equal(getContentPreview(text, 1600).length, 1600);
  assert.equal(getContentPreview(text, 140).length, 140);
  assert.equal(getContentPreview(text).length, 5000);
});

test('splitTextIntoChunks never exceeds maxChunkSize even when newline/punctuation sits at index limit', () => {
  const limit = 250;
  // Place a newline exactly at index `limit` (250) and punctuation at `limit`
  const withBoundaryNewline = `${'a'.repeat(limit)}\n${'b'.repeat(300)}`;
  const chunksA = splitTextIntoChunks(withBoundaryNewline, limit);
  assert.equal(chunksA.map((c) => c.content).join(''), withBoundaryNewline);
  chunksA.forEach((c) => assert.ok(c.charCount <= limit, `chunk exceeded limit: ${c.charCount}`));

  const withBoundaryPunct = `${'a'.repeat(limit)};${'b'.repeat(300)}`;
  const chunksB = splitTextIntoChunks(withBoundaryPunct, limit);
  assert.equal(chunksB.map((c) => c.content).join(''), withBoundaryPunct);
  chunksB.forEach((c) => assert.ok(c.charCount <= limit, `chunk exceeded limit: ${c.charCount}`));
});

test('codeDetectionService caches non-code items by fingerprint and re-checks only when modified', async () => {
  clearCodeDetectionCache();
  let detectCalls = 0;
  const detectLanguage = async (content) => {
    detectCalls += 1;
    return content.includes('function ') ? 'javascript' : null;
  };
  const invoked = [];
  const invoke = async (cmd, payload) => {
    invoked.push([cmd, payload]);
  };
  const storeUpdates = [];
  const updateStore = (id, lang) => storeUpdates.push([id, lang]);

  const plainItem = { id: 'plain-1', type_: 'text', content: 'just a regular note', updated_at: 100 };
  await detectAndUpdateCodeLanguage([plainItem], updateStore, { detectLanguage, invoke });
  assert.equal(detectCalls, 1);

  // Second run with unchanged item must hit negative cache and skip detectLanguage
  await detectAndUpdateCodeLanguage([plainItem], updateStore, { detectLanguage, invoke });
  assert.equal(detectCalls, 1);

  // Modified item (new updated_at/content) must re-run detection and persist discovered language
  const editedItem = { ...plainItem, content: 'function demo() { return 1; }', updated_at: 101 };
  await detectAndUpdateCodeLanguage([editedItem], updateStore, { detectLanguage, invoke });
  assert.equal(detectCalls, 2);
  assert.deepEqual(invoked, [['update_item_code_language', { id: 'plain-1', codeLanguage: 'javascript' }]]);
  assert.deepEqual(storeUpdates, [['plain-1', 'javascript']]);
});
