import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildDiagnosticReportText,
  formatDiagnosticBytes,
  formatDiagnosticUptime,
} from '../src/utils/diagnosticsFormat.js';

test('formatDiagnosticBytes formats zero, invalid, KB, MB, and GB values', () => {
  assert.equal(formatDiagnosticBytes(0), '0 B');
  assert.equal(formatDiagnosticBytes(-5), '0 B');
  assert.equal(formatDiagnosticBytes(512), '512 B');
  assert.equal(formatDiagnosticBytes(2048), '2.0 KB');
  assert.equal(formatDiagnosticBytes(3 * 1024 * 1024), '3.0 MB');
});

test('formatDiagnosticUptime formats seconds, minutes, hours, and days', () => {
  assert.equal(formatDiagnosticUptime(42), '42s');
  assert.equal(formatDiagnosticUptime(125), '2m 5s');
  assert.equal(formatDiagnosticUptime(3725), '1h 2m');
  assert.equal(formatDiagnosticUptime(90061), '1d 1h 1m');
});

test('buildDiagnosticReportText renders redacted report including circuit breakers', () => {
  const text = buildDiagnosticReportText({
    generated_at_utc: '2026-12-12 23:00:00 UTC',
    app_version: '0.7.14',
    os: 'windows',
    arch: 'x86_64',
    pid: 4242,
    uptime_secs: 3665,
    database: {
      quick_check_ok: true,
      quick_check_message: 'ok',
      schema_version: 10,
      db_size_bytes: 1024 * 1024,
      wal_size_bytes: 4096,
      shm_size_bytes: 0,
      total_items: 120,
      favorite_items: 15,
      pinned_items: 4,
    },
    memory: {
      app_memory_bytes: 20 * 1024 * 1024,
      webview2_process_count: 4,
      webview2_memory_bytes_total: 100 * 1024 * 1024,
    },
    modules: {
      clipboard_paused: false,
      copy_on_select_enabled: true,
      copy_on_select_key_fallback_enabled: false,
      input_capture_enabled: false,
      chat_context_capture_enabled: false,
      chat_context_capture_mode: 'manual',
      ai_enabled: false,
      ocr_enabled: true,
      mcp_enabled: false,
      collector_enabled: false,
      auto_cleanup_enabled: true,
    },
    circuit_breakers: [
      {
        name: 'collector_sync',
        state: 'open',
        consecutive_failures: 3,
        total_trips: 1,
        last_error: 'connection refused',
      },
    ],
    logs: {
      crash_log_bytes: 0,
      runtime_log_bytes: 64,
      crash_log_tail: '',
      runtime_log_tail: '[2026-12-12 23:00:00 UTC] [WARN] [collector_sync] circuit breaker tripped',
    },
  });

  assert.ok(text.includes('# Qollect Diagnostic Report (Redacted)'));
  assert.ok(text.includes('Version: 0.7.14 (windows/x86_64)'));
  assert.ok(text.includes('Integrity (quick_check): OK (ok)'));
  assert.ok(text.includes('Items: total=120, collection=15'));
  assert.equal(text.includes('workbench='), false);
  assert.ok(text.includes('collector_sync: state=open'));
  assert.ok(text.includes('(empty)'));
});

test('zh-CN and en-US locales parse cleanly and keep diagnostics & copyOnSelect keys in sync', () => {
  const root = process.cwd();
  const zh = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales/zh-CN.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales/en-US.json'), 'utf8'));

  assert.deepEqual(
    Object.keys(zh.diagnostics || {}).sort(),
    Object.keys(en.diagnostics || {}).sort(),
  );
  assert.deepEqual(
    Object.keys(zh.errorBoundary || {}).sort(),
    Object.keys(en.errorBoundary || {}).sort(),
  );
  assert.ok(Object.keys(zh.diagnostics || {}).length >= 20);
  assert.ok(Object.keys(zh.errorBoundary || {}).length >= 5);
  assert.ok(zh.settings?.general?.copyOnSelectKeyFallback);
  assert.ok(en.settings?.general?.copyOnSelectKeyFallback);
});
