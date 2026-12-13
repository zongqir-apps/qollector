import { useCallback, useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  buildDiagnosticReportText,
  formatDiagnosticBytes,
  formatDiagnosticUptime,
} from '../../utils/diagnosticsFormat';
import './DiagnosticsDoctorCard.css';

function DiagnosticsDoctorCard({ t }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState(null);
  const [activeLogTab, setActiveLogTab] = useState(null); // null | 'crash' | 'runtime'
  const [logContent, setLogContent] = useState('');
  const [logLoading, setLogLoading] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);

  const loadHealthReport = useCallback(async (runQuickCheck = true) => {
    setLoading(true);
    setError('');
    try {
      const result = await invoke('get_health_report', { runQuickCheck });
      setReport((prev) => {
        if (
          !runQuickCheck
          && result?.database?.quick_check_message === 'skipped'
          && prev?.database
          && prev.database.quick_check_message !== 'skipped'
        ) {
          return {
            ...result,
            database: {
              ...result.database,
              quick_check_ok: prev.database.quick_check_ok,
              quick_check_message: prev.database.quick_check_message,
            },
          };
        }
        return result;
      });
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    invoke('get_health_report', { runQuickCheck: true })
      .then((result) => {
        if (active) setReport(result);
      })
      .catch((err) => {
        if (active) setError(String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const trippedBreakers = useMemo(
    () => (report?.circuit_breakers || []).filter((cb) => cb.state !== 'closed'),
    [report],
  );

  const isHealthy = Boolean(
    report && report.database?.quick_check_ok !== false && trippedBreakers.length === 0,
  );

  const handleToggleLogTab = async (tab) => {
    if (activeLogTab === tab) {
      setActiveLogTab(null);
      return;
    }
    setActiveLogTab(tab);
    setLogLoading(true);
    try {
      const cmd = tab === 'crash' ? 'get_crash_log' : 'get_runtime_log';
      const text = await invoke(cmd, { tailLines: 200 });
      setLogContent(typeof text === 'string' ? text : '');
    } catch (err) {
      setLogContent(String(err));
    } finally {
      setLogLoading(false);
    }
  };

  const handleCopyReport = async () => {
    if (!report) return;
    const text = buildDiagnosticReportText(report);
    try {
      await invoke('copy_plain_text', { text });
      setStatusMessage({ type: 'success', text: t('diagnostics.copied') });
    } catch {
      try {
        await navigator.clipboard.writeText(text);
        setStatusMessage({ type: 'success', text: t('diagnostics.copied') });
      } catch (err) {
        setStatusMessage({ type: 'error', text: t('diagnostics.copyFailed', { error: String(err) }) });
      }
    }
  };

  const handleClearLogs = async () => {
    setClearingLogs(true);
    setStatusMessage(null);
    try {
      await Promise.all([
        invoke('clear_crash_log'),
        invoke('clear_runtime_log'),
      ]);
      setLogContent('');
      await loadHealthReport(false);
      setStatusMessage({ type: 'success', text: t('diagnostics.logsCleared') });
    } catch (err) {
      setStatusMessage({ type: 'error', text: t('diagnostics.clearLogsFailed', { error: String(err) }) });
    } finally {
      setClearingLogs(false);
    }
  };

  return (
    <div className="diagnostics-doctor-card">
      <div className="diagnostics-doctor-head">
        <div className="diagnostics-doctor-title-wrap">
          <strong className="diagnostics-doctor-title">{t('diagnostics.title')}</strong>
          <small className="diagnostics-doctor-subtitle">{t('diagnostics.subtitle')}</small>
        </div>
        {report && (
          <span className={`diagnostics-health-badge ${isHealthy ? 'ok' : 'warn'}`}>
            {isHealthy ? t('diagnostics.statusHealthy') : t('diagnostics.statusWarning')}
          </span>
        )}
      </div>

      {error && (
        <small className="setting-status error">
          {t('diagnostics.loadFailed', { error })}
        </small>
      )}

      {report && (
        <div className="diagnostics-metrics-grid">
          <div className="diagnostics-metric-item">
            <span className="diagnostics-metric-label">{t('diagnostics.versionUptime')}</span>
            <span className="diagnostics-metric-value">
              v{report.app_version} · {formatDiagnosticUptime(report.uptime_secs)}
            </span>
          </div>

          <div className="diagnostics-metric-item">
            <span className="diagnostics-metric-label">{t('diagnostics.databaseHealth')}</span>
            <span className="diagnostics-metric-value">
              {report.database?.quick_check_ok ? t('diagnostics.dbOk') : t('diagnostics.dbWarn')}
              {' · '}
              {formatDiagnosticBytes(report.database?.db_size_bytes)}
              {report.database?.wal_size_bytes > 0
                ? ` (WAL ${formatDiagnosticBytes(report.database.wal_size_bytes)})`
                : ''}
            </span>
          </div>

          <div className="diagnostics-metric-item">
            <span className="diagnostics-metric-label">{t('diagnostics.itemCounts')}</span>
            <span className="diagnostics-metric-value">
              {t('diagnostics.itemCountsValue', {
                total: report.database?.total_items ?? 0,
                collection: report.database?.favorite_items ?? 0,
                workbench: report.database?.pinned_items ?? 0,
              })}
            </span>
          </div>

          <div className="diagnostics-metric-item">
            <span className="diagnostics-metric-label">{t('diagnostics.memoryUsage')}</span>
            <span className="diagnostics-metric-value">
              App {formatDiagnosticBytes(report.memory?.app_memory_bytes)} · WebView2{' '}
              {formatDiagnosticBytes(report.memory?.webview2_memory_bytes_total)}
            </span>
          </div>
        </div>
      )}

      {trippedBreakers.length > 0 && (
        <div className="diagnostics-breaker-alert">
          <strong>{t('diagnostics.trippedBreakersTitle', { count: trippedBreakers.length })}</strong>
          {trippedBreakers.map((cb) => (
            <div key={cb.name} className="diagnostics-breaker-row">
              <span>{cb.name}</span>
              <span>
                {cb.state}
                {cb.cooldown_remaining_secs > 0 ? ` (${cb.cooldown_remaining_secs}s)` : ''}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="setting-btn-row diagnostics-actions">
        <button
          type="button"
          className="test-btn secondary"
          onClick={() => loadHealthReport(true)}
          disabled={loading}
        >
          {loading ? t('diagnostics.refreshing') : t('diagnostics.refresh')}
        </button>
        <button
          type="button"
          className="test-btn"
          onClick={handleCopyReport}
          disabled={!report || loading}
        >
          {t('diagnostics.copyReport')}
        </button>
        <button
          type="button"
          className={`test-btn secondary ${activeLogTab === 'crash' ? 'is-active' : ''}`}
          onClick={() => handleToggleLogTab('crash')}
        >
          {t('diagnostics.viewCrashLog')}
        </button>
        <button
          type="button"
          className={`test-btn secondary ${activeLogTab === 'runtime' ? 'is-active' : ''}`}
          onClick={() => handleToggleLogTab('runtime')}
        >
          {t('diagnostics.viewRuntimeLog')}
        </button>
        <button
          type="button"
          className="test-btn secondary"
          onClick={handleClearLogs}
          disabled={clearingLogs || loading}
        >
          {clearingLogs ? t('diagnostics.clearingLogs') : t('diagnostics.clearLogs')}
        </button>
      </div>

      {statusMessage && (
        <small className={`setting-status ${statusMessage.type}`}>
          {statusMessage.text}
        </small>
      )}

      {activeLogTab && (
        <div className="diagnostics-log-panel">
          <div className="diagnostics-log-panel-head">
            <span>
              {activeLogTab === 'crash'
                ? t('diagnostics.crashLogTitle')
                : t('diagnostics.runtimeLogTitle')}
            </span>
            <span>
              {formatDiagnosticBytes(
                activeLogTab === 'crash'
                  ? report?.logs?.crash_log_bytes
                  : report?.logs?.runtime_log_bytes,
              )}
            </span>
          </div>
          <pre className="diagnostics-log-viewer">
            {logLoading
              ? t('diagnostics.loadingLog')
              : logContent.trim() || t('diagnostics.emptyLog')}
          </pre>
        </div>
      )}
    </div>
  );
}

export default DiagnosticsDoctorCard;
