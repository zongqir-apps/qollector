import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFrontendErrorReporter,
  normalizeFrontendError,
} from '../src/utils/frontendErrorReporter.js';

test('normalizeFrontendError handles Error, string, plain object, and null safely', () => {
  const err = new Error('boom');
  const fromErr = normalizeFrontendError(err);
  assert.equal(fromErr.message, 'boom');
  assert.ok(fromErr.stack.includes('boom'));

  assert.deepEqual(normalizeFrontendError('string rejection'), {
    message: 'string rejection',
    stack: '',
  });
  assert.equal(normalizeFrontendError({ reason: 'network' }).message, 'network');
  assert.equal(normalizeFrontendError(null, 'fallback').message, 'fallback');
});

test('createFrontendErrorReporter deduplicates rapid repeats and enforces per-minute cap', () => {
  let now = 1_000;
  const sent = [];
  const report = createFrontendErrorReporter({
    reportFn: (payload) => sent.push(payload),
    dedupeWindowMs: 5000,
    maxPerMinute: 3,
    nowFn: () => now,
  });

  assert.equal(report('window.error', new Error('same error')), true);
  assert.equal(report('window.error', new Error('same error')), false); // deduped within 5s

  now += 6000;
  assert.equal(report('window.error', new Error('same error')), true); // outside dedupe window
  assert.equal(report('window.error', new Error('error two')), true);
  assert.equal(report('window.error', new Error('error three')), false); // capped at maxPerMinute = 3

  assert.equal(sent.length, 3);
  assert.equal(sent[0].source, 'window.error');
});
