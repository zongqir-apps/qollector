export function formatDiagnosticBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = num;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return unitIndex === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[unitIndex]}`;
}

export function formatDiagnosticUptime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

export function buildDiagnosticReportText(report) {
  if (!report) return '';
  const db = report.database || {};
  const mem = report.memory || {};
  const modules = report.modules || {};
  const breakers = Array.isArray(report.circuit_breakers) ? report.circuit_breakers : [];
  const logs = report.logs || {};

  const lines = [
    '# Qollect Diagnostic Report (Redacted)',
    `Generated: ${report.generated_at_utc || 'unknown'}`,
    `Version: ${report.app_version || 'unknown'} (${report.os || 'unknown'}/${report.arch || 'unknown'})`,
    `PID: ${report.pid ?? 'unknown'} | Uptime: ${formatDiagnosticUptime(report.uptime_secs)}`,
    '',
    '## Database',
    `- Integrity (quick_check): ${db.quick_check_ok ? 'OK' : 'WARN'} (${db.quick_check_message || 'unknown'})`,
    `- Schema Version: v${db.schema_version ?? 0}`,
    `- Size: DB ${formatDiagnosticBytes(db.db_size_bytes)}, WAL ${formatDiagnosticBytes(db.wal_size_bytes)}, SHM ${formatDiagnosticBytes(db.shm_size_bytes)}`,
    `- Items: total=${db.total_items ?? 0}, collection=${db.favorite_items ?? 0}, workbench=${db.pinned_items ?? 0}`,
    '',
    '## Memory',
    `- App Process: ${formatDiagnosticBytes(mem.app_memory_bytes)}`,
    `- WebView2 (${mem.webview2_process_count ?? 0} procs): ${formatDiagnosticBytes(mem.webview2_memory_bytes_total)}`,
    '',
    '## Modules',
    `- clipboard_paused=${Boolean(modules.clipboard_paused)}, auto_cleanup=${Boolean(modules.auto_cleanup_enabled)}`,
    `- copy_on_select=${Boolean(modules.copy_on_select_enabled)} (key_fallback=${Boolean(modules.copy_on_select_key_fallback_enabled)})`,
    `- input_capture=${Boolean(modules.input_capture_enabled)}, chat_context=${Boolean(modules.chat_context_capture_enabled)} (${modules.chat_context_capture_mode || 'default'})`,
    `- ai=${Boolean(modules.ai_enabled)}, ocr=${Boolean(modules.ocr_enabled)}, mcp=${Boolean(modules.mcp_enabled)}, collector=${Boolean(modules.collector_enabled)}`,
  ];

  if (breakers.length > 0) {
    lines.push('', '## Circuit Breakers');
    for (const cb of breakers) {
      lines.push(
        `- ${cb.name}: state=${cb.state}, consecutive_failures=${cb.consecutive_failures}, total_trips=${cb.total_trips}${cb.last_error ? `, last_error="${cb.last_error}"` : ''}`,
      );
    }
  }

  lines.push(
    '',
    `## Crash / Lifecycle Log (${formatDiagnosticBytes(logs.crash_log_bytes)})`,
    '```text',
    (logs.crash_log_tail || '(empty)').trim() || '(empty)',
    '```',
    '',
    `## Runtime Log (${formatDiagnosticBytes(logs.runtime_log_bytes)})`,
    '```text',
    (logs.runtime_log_tail || '(empty)').trim() || '(empty)',
    '```',
  );

  return lines.join('\n');
}
