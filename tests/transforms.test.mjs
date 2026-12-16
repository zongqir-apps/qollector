import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMatchingTransforms } from '../src/utils/transforms/index.js';
import {
  cleanTerminalCommandLine,
  isMarkdownDocument,
  terminalRule,
} from '../src/utils/transforms/rules/terminalRule.js';
import { jsonPrettyRule, jsonCompactRule } from '../src/utils/transforms/rules/jsonRule.js';
import { urlRule } from '../src/utils/transforms/rules/urlRule.js';
import {
  isCurlCommand,
  parseCurl,
  formatAsCleanCurl,
} from '../src/utils/curlParser.js';

test('terminal rule cleans shell prompts without corrupting Markdown headings', () => {
  assert.deepEqual(cleanTerminalCommandLine('$ npm run build'), {
    isCommand: true,
    cleaned: 'npm run build',
  });
  assert.deepEqual(cleanTerminalCommandLine('PS C:\\repo> git status'), {
    isCommand: true,
    cleaned: 'git status',
  });
  const mdDoc = '## Architecture\n\n- [x] Ship CI gate\n- [ ] Verify release\n';
  assert.equal(isMarkdownDocument(mdDoc), true);
  assert.equal(terminalRule.match(mdDoc), false);
});

test('json rules match and round-trip pretty/compact JSON', () => {
  const compact = '{"name":"Qollect","count":3}';
  assert.equal(jsonPrettyRule.match(compact), true);
  const pretty = jsonPrettyRule.apply(compact);
  assert.ok(pretty.includes('\n'));
  assert.equal(jsonCompactRule.apply(pretty), compact);
});

test('url rule decodes percent-encoded UTF-8 Chinese links', () => {
  const encoded = 'https://example.com/search?q=%E5%89%AA%E8%B4%B4%E6%9D%BF';
  assert.equal(urlRule.match(encoded), true);
  assert.equal(urlRule.apply(encoded), 'https://example.com/search?q=剪贴板');
});

test('resolveMatchingTransforms returns prioritized matches and handles empty input', () => {
  assert.deepEqual(resolveMatchingTransforms(''), []);
  const matches = resolveMatchingTransforms('{"a":1,"b":2}');
  assert.ok(matches.length > 0);
  for (let i = 1; i < matches.length; i += 1) {
    assert.ok((matches[i - 1].priority || 100) <= (matches[i].priority || 100));
  }
});

test('curlParser parses POST JSON request with headers and formats clean cURL', () => {
  const cmd = `curl -X POST 'https://api.example.com/v1/items' -H 'Authorization: Bearer tok123' -H 'Content-Type: application/json' -d '{"title":"demo"}'`;
  assert.equal(isCurlCommand(cmd), true);

  const parsed = parseCurl(cmd);
  assert.equal(parsed.method, 'POST');
  assert.equal(parsed.url, 'https://api.example.com/v1/items');
  assert.equal(parsed.rawBody, '{"title":"demo"}');
  assert.equal(parsed.isJsonBody, true);
  assert.equal(parsed.bearerToken, 'tok123');
  assert.ok(parsed.headers.some((h) => h.name.toLowerCase() === 'authorization'));

  const cleanCurl = formatAsCleanCurl(parsed);
  assert.ok(cleanCurl.includes('https://api.example.com/v1/items'));
  assert.ok(cleanCurl.includes('curl -X POST'));
});
