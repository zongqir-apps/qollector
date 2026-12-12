import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSearchRequest,
  OPEN_ENDED_DATE_MAX_TS,
  SEARCH_REQUEST_TRIGGER_MODE,
} from '../src/utils/searchRequestBuilder.js';

const mockT = (key, opts) => {
  const dict = {
    'tag.source': '来源:',
    'tag.type': '类型:',
    'tag.types.text': '文本',
    'tag.types.image': '图片',
    'tag.types.file': '文件',
    'tag.types.link': '链接',
    'tag.types.code': '代码',
    'search.typeFilter.image': '图片',
  };
  return dict[key] ?? opts?.defaultValue ?? key;
};

test('empty query and default filters do not trigger backend search', () => {
  const req = buildSearchRequest({ queryText: '   ', t: mockT });
  assert.equal(req.query, '');
  assert.equal(req.filters, undefined);
  assert.equal(req.hasStructuredFilters, false);
  assert.equal(req.shouldQueryBackend, false);
});

test('collection favorites filter pushes down is_favorite without mixing is_pinned', () => {
  const req = buildSearchRequest({
    showFavoritesOnly: true,
    selectedTags: ['工作', '来源:Chrome', '类型:图片'],
    t: mockT,
  });

  assert.equal(req.shouldQueryBackend, true);
  assert.equal(req.filters.is_favorite, true);
  assert.equal('is_pinned' in req.filters, false);
  assert.deepEqual(req.filters.tag_filter, ['工作']);
  assert.deepEqual(req.filters.source_filter, ['Chrome']);
  assert.deepEqual(req.filters.type_tag_filter, ['image']);
});

test('code type filter maps to require_code_language instead of type_filter', () => {
  const req = buildSearchRequest({ selectedType: 'code', t: mockT });
  assert.equal(req.filters.require_code_language, true);
  assert.equal('type_filter' in req.filters, false);
});

test('ADDITIONAL_STRUCTURED_FILTER waits for user filter beyond workbench baseFilters', () => {
  const idle = buildSearchRequest({
    baseFilters: { is_pinned: true, workbench_id: 'wb_1' },
    triggerMode: SEARCH_REQUEST_TRIGGER_MODE.ADDITIONAL_STRUCTURED_FILTER,
    t: mockT,
  });
  assert.equal(idle.hasStructuredFilters, true);
  assert.equal(idle.hasAdditionalStructuredFilters, false);
  assert.equal(idle.shouldQueryBackend, false);

  const active = buildSearchRequest({
    baseFilters: { is_pinned: true, workbench_id: 'wb_1' },
    selectedTags: ['紧急'],
    triggerMode: SEARCH_REQUEST_TRIGGER_MODE.ADDITIONAL_STRUCTURED_FILTER,
    t: mockT,
  });
  assert.equal(active.shouldQueryBackend, true);
  assert.equal(active.filters.is_pinned, true);
  assert.equal(active.filters.workbench_id, 'wb_1');
  assert.deepEqual(active.filters.tag_filter, ['紧急']);
});

test('open-ended date ranges clamp missing and null bounds cleanly', () => {
  const startOnly = buildSearchRequest({
    selectedDateRange: { start: 1700000000, end: null },
    t: mockT,
  });
  assert.deepEqual(startOnly.filters.date_range, {
    start: 1700000000,
    end: OPEN_ENDED_DATE_MAX_TS,
  });

  const endOnly = buildSearchRequest({
    selectedDateRange: { start: null, end: 1700009999 },
    t: mockT,
  });
  assert.deepEqual(endOnly.filters.date_range, {
    start: 0,
    end: 1700009999,
  });

  const bothNull = buildSearchRequest({
    selectedDateRange: { start: null, end: null },
    t: mockT,
  });
  assert.equal(bothNull.shouldQueryBackend, false);
  assert.equal(bothNull.filters, undefined);
});
