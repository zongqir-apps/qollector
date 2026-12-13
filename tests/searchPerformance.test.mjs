import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  PINYIN_SCAN_CHAR_LIMIT,
  buildSearchExplain,
  createSearchExplainCache,
  findFirstMatch,
  isPinyinEligibleTerm,
  tokenizeSearchQuery,
} from '../src/utils/searchExplain.js';

const mockT = (key) => {
  const dict = {
    'search.typeFilter.text': '文本',
    'search.typeFilter.image': '图片',
    'search.typeFilter.file': '文件',
    'search.typeFilter.link': '链接',
    'search.typeFilter.code': '代码',
  };
  return dict[key] ?? key;
};

test('isPinyinEligibleTerm only admits lowercase ASCII terms of length >= 2', () => {
  assert.equal(isPinyinEligibleTerm('wx'), true);
  assert.equal(isPinyinEligibleTerm('jiantieban'), true);

  assert.equal(isPinyinEligibleTerm(''), false);
  assert.equal(isPinyinEligibleTerm('a'), false);
  assert.equal(isPinyinEligibleTerm('WX'), false);
  assert.equal(isPinyinEligibleTerm('微信'), false);
  assert.equal(isPinyinEligibleTerm('v2ray'), false);
  assert.equal(isPinyinEligibleTerm('foo-bar'), false);
  assert.equal(isPinyinEligibleTerm(null), false);
});

test('tokenizeSearchQuery normalizes whitespace, lowercases, and caps at 6 terms', () => {
  assert.deepEqual(
    tokenizeSearchQuery('  Hello   WORLD  one two three four five six  '),
    ['hello', 'world', 'one', 'two', 'three', 'four'],
  );
  assert.deepEqual(tokenizeSearchQuery('   '), []);
});

test('findFirstMatch matches literal substrings past PINYIN_SCAN_CHAR_LIMIT and bounds PinyinMatch', () => {
  const longPrefix = '普通中文日志内容记录'.repeat(40); // 400 chars > PINYIN_SCAN_CHAR_LIMIT
  assert.ok(longPrefix.length > PINYIN_SCAN_CHAR_LIMIT);

  // Literal substring match still works deep inside long text
  const deepLiteral = findFirstMatch(`${longPrefix}目标关键字尾部`, ['目标关键字']);
  assert.ok(deepLiteral);
  assert.equal(deepLiteral.term, '目标关键字');
  assert.equal(deepLiteral.index, longPrefix.length);

  // ASCII pinyin term matches within the first PINYIN_SCAN_CHAR_LIMIT chars
  const nearPinyin = findFirstMatch('这是一个剪贴板性能测试样例', ['jtb']);
  assert.ok(nearPinyin);
  assert.equal(nearPinyin.term, '剪贴板');

  // ASCII pinyin term beyond PINYIN_SCAN_CHAR_LIMIT is intentionally skipped to prevent stalls
  const farPinyin = findFirstMatch(`${longPrefix}微信支付账单`, ['wxzf']);
  assert.equal(farPinyin, null);

  // Pure Chinese non-match bypasses PinyinMatch entirely and returns null immediately
  const chineseMiss = findFirstMatch(`${longPrefix}其他文本`, ['不存在词条']);
  assert.equal(chineseMiss, null);
});

test('buildSearchExplain parses metadata once and classifies all match sources', () => {
  const item = {
    id: 'item-1',
    type_: 'text',
    updated_at: 1700000100,
    content: 'Project deployment checklist for Qollect',
    user_note: '紧急发布清单',
    ocr_text: 'Screenshot error 502',
    tags: JSON.stringify(['Release', 'AI:运维排障']),
    metadata: JSON.stringify({
      source_app: 'Code.exe',
      window_title: 'qollector - Visual Studio Code',
      ai_retrieval: {
        summary: '生产发布前巡检记录',
        queries: ['如何回滚版本', '部署检查项'],
      },
    }),
  };

  const noteExplain = buildSearchExplain(item, ['紧急发布'], mockT);
  assert.ok(noteExplain);
  assert.ok(noteExplain.sources.includes('note'));
  assert.equal(noteExplain.highlightTerm, '紧急发布');

  const sourceExplain = buildSearchExplain(item, ['code'], mockT);
  assert.ok(sourceExplain);
  assert.ok(sourceExplain.sources.includes('source'));
  assert.ok(sourceExplain.sources.includes('windowTitle'));

  const aiExplain = buildSearchExplain(item, ['巡检'], mockT);
  assert.ok(aiExplain);
  assert.ok(aiExplain.sources.includes('aiSummary'));

  const intentExplain = buildSearchExplain(item, ['回滚版本'], mockT);
  assert.ok(intentExplain);
  assert.ok(intentExplain.sources.includes('aiIntent'));

  const tagExplain = buildSearchExplain(item, ['运维排障'], mockT);
  assert.ok(tagExplain);
  assert.ok(tagExplain.sources.includes('tag'));
});

test('createSearchExplainCache preserves referential equality, resets on query change, and bounds size', () => {
  const cache = createSearchExplainCache(3);
  const termsA = ['deploy'];
  const termsB = ['other'];
  const item1 = { id: '1', type_: 'text', updated_at: 100, content: 'deploy service one' };
  const item2 = { id: '2', type_: 'text', updated_at: 100, content: 'deploy service two' };
  const item3 = { id: '3', type_: 'text', updated_at: 100, content: 'deploy service three' };
  const item4 = { id: '4', type_: 'text', updated_at: 100, content: 'deploy service four' };

  const first = cache.getOrCompute(item1, termsA, 'deploy', mockT);
  const repeat = cache.getOrCompute(item1, termsA, 'deploy', mockT);
  assert.strictEqual(first, repeat, 'repeat lookup should preserve object identity for React.memo');

  // Updating item.updated_at invalidates entry
  const updated = cache.getOrCompute({ ...item1, updated_at: 200 }, termsA, 'deploy', mockT);
  assert.notStrictEqual(first, updated);

  // Capacity bound is respected
  cache.getOrCompute(item2, termsA, 'deploy', mockT);
  cache.getOrCompute(item3, termsA, 'deploy', mockT);
  cache.getOrCompute(item4, termsA, 'deploy', mockT);
  assert.equal(cache.size(), 3);

  // Switching query resets cache immediately
  cache.getOrCompute(item1, termsB, 'other', mockT);
  assert.equal(cache.size(), 1);
});

test('lazy visible-row search explain on 20 long Chinese items stays under 150ms', () => {
  const longBody = '这是一段模拟剪贴板真实长文本日志与中文业务文档的测试段落，包含接口地址与排障步骤。'.repeat(90); // ~3690 chars
  const visibleItems = Array.from({ length: 20 }, (_, i) => ({
    id: `perf-${i}`,
    type_: 'text',
    updated_at: 1700000000 + i,
    content: longBody,
    ocr_text: longBody.slice(0, 1200),
    user_note: '日常排查备忘',
    tags: JSON.stringify(['工作', 'AI:技术笔记']),
    metadata: JSON.stringify({ source_app: 'WeChat.exe', window_title: '工作群聊' }),
  }));

  const cache = createSearchExplainCache(240);
  const t0 = performance.now();
  // Test both a pure ASCII pinyin miss (worst case) and a Chinese miss
  for (const item of visibleItems) {
    cache.getOrCompute(item, ['wxzf'], 'wxzf', mockT);
  }
  for (const item of visibleItems) {
    cache.getOrCompute(item, ['不存在关键字'], '不存在关键字', mockT);
  }
  const elapsedMs = performance.now() - t0;

  assert.ok(
    elapsedMs < 150,
    `visible-row search explain took ${elapsedMs.toFixed(1)}ms, expected < 150ms`,
  );
});
