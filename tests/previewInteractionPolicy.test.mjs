import test from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldIgnoreCardDoubleClickTarget,
  shouldIgnoreDragStartTarget,
  shouldIgnoreLongPressTarget,
  openItemPreview,
} from '../src/utils/previewInteractionPolicy.js';

class MockElement {
  constructor({ tagName = 'div', classes = [], attrs = {}, parent = null } = {}) {
    this.tagName = tagName.toLowerCase();
    this.classes = new Set(classes);
    this.attrs = attrs;
    this.parent = parent;
  }

  matchesSingle(selector) {
    const trimmed = selector.trim();
    if (!trimmed) return false;

    if (trimmed.startsWith('[')) {
      const match = trimmed.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
      if (!match) return false;
      const [, attr, expected] = match;
      if (!(attr in this.attrs)) return false;
      return expected === undefined ? true : String(this.attrs[attr]) === expected;
    }

    if (trimmed.startsWith('.')) {
      const classParts = trimmed.slice(1).split('.');
      return classParts.every((cls) => this.classes.has(cls));
    }

    return this.tagName === trimmed.toLowerCase();
  }

  closest(selectorList) {
    const selectors = selectorList.split(',').map((s) => s.trim()).filter(Boolean);
    let node = this;
    while (node) {
      if (selectors.some((sel) => node.matchesSingle(sel))) {
        return node;
      }
      node = node.parent;
    }
    return null;
  }
}

globalThis.Element = MockElement;

test('card root with role="button" does NOT block double-click on itself', () => {
  const cardRoot = new MockElement({ tagName: 'div', attrs: { role: 'button' } });
  const plainBody = new MockElement({ tagName: 'div', classes: ['compact-card-body'], parent: cardRoot });

  assert.equal(shouldIgnoreCardDoubleClickTarget(cardRoot, cardRoot), false);
  assert.equal(shouldIgnoreCardDoubleClickTarget(plainBody, cardRoot), false);
});

test('interactive child controls inside card block double-click, drag, and long-press', () => {
  const cardRoot = new MockElement({ tagName: 'div', attrs: { role: 'button' } });
  const actionBtn = new MockElement({ tagName: 'button', classes: ['panel-card-action-btn'], parent: cardRoot });
  const colorPopover = new MockElement({ tagName: 'div', classes: ['color-picker-popover'], parent: cardRoot });
  const colorDot = new MockElement({ tagName: 'span', parent: colorPopover });
  const clickableTag = new MockElement({ tagName: 'span', classes: ['compact-tag', 'clickable'], parent: cardRoot });

  for (const el of [actionBtn, colorPopover, colorDot, clickableTag]) {
    assert.equal(shouldIgnoreCardDoubleClickTarget(el, cardRoot), true);
    assert.equal(shouldIgnoreDragStartTarget(el), true);
    assert.equal(shouldIgnoreLongPressTarget(el), true);
  }
});

test('selectable text regions block drag/long-press but still allow card double-click copy', () => {
  const cardRoot = new MockElement({ tagName: 'div', attrs: { role: 'button' } });
  const textEl = new MockElement({ tagName: 'div', classes: ['compact-card-text'], parent: cardRoot });
  const noteEl = new MockElement({ tagName: 'div', classes: ['compact-card-note'], parent: cardRoot });

  for (const el of [textEl, noteEl]) {
    assert.equal(shouldIgnoreCardDoubleClickTarget(el, cardRoot), false);
    assert.equal(shouldIgnoreDragStartTarget(el), true);
    assert.equal(shouldIgnoreLongPressTarget(el), true);
  }
});

test('openItemPreview forwards arguments only when callback and item are valid', () => {
  const calls = [];
  openItemPreview((mode, item, opts) => calls.push({ mode, item, opts }), { id: '1' }, { pinned: true });
  openItemPreview(null, { id: '1' });
  openItemPreview(() => calls.push('should-not-run'), null);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { mode: 'preview', item: { id: '1' }, opts: { pinned: true } });
});
