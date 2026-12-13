use parking_lot::Mutex;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::OnceLock;

const CRASH_LOG_RETENTION_HOURS: i64 = 24 * 7; // Keep 7 days of crash & lifecycle history
const CRASH_LOG_MAX_BYTES: usize = 512 * 1024;
const RUNTIME_LOG_RETENTION_HOURS: i64 = 24 * 7; // Keep 7 days of redacted runtime diagnostics
const RUNTIME_LOG_MAX_BYTES: usize = 512 * 1024;
const RUNTIME_PRUNE_INTERVAL_WRITES: usize = 64;
const MAX_RUNTIME_MSG_CHARS: usize = 600;
const MAX_FRONTEND_STACK_CHARS: usize = 4000;

static LOG_WRITE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static RUNTIME_WRITE_COUNT: AtomicUsize = AtomicUsize::new(0);

fn log_write_lock() -> &'static Mutex<()> {
    LOG_WRITE_LOCK.get_or_init(|| Mutex::new(()))
}

fn app_data_dir() -> PathBuf {
    crate::config::secure_store::authoritative_app_data_dir()
}

fn crash_log_path() -> PathBuf {
    app_data_dir().join("crash.log")
}

fn runtime_log_path() -> PathBuf {
    app_data_dir().join("runtime.log")
}

fn parse_entry_timestamp(line: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    let trimmed = line.strip_prefix("===")?;
    let trimmed = trimmed.strip_suffix(" ===")?;
    let (_, ts) = trimmed.rsplit_once(" at ")?;
    let naive = chrono::NaiveDateTime::parse_from_str(ts.trim(), "%Y-%m-%d %H:%M:%S UTC").ok()?;
    Some(chrono::DateTime::<chrono::Utc>::from_naive_utc_and_offset(
        naive,
        chrono::Utc,
    ))
}

fn parse_runtime_line_timestamp(line: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    let rest = line.strip_prefix('[')?;
    let end = rest.find(']')?;
    let ts = &rest[..end];
    let naive = chrono::NaiveDateTime::parse_from_str(ts.trim(), "%Y-%m-%d %H:%M:%S UTC").ok()?;
    Some(chrono::DateTime::<chrono::Utc>::from_naive_utc_and_offset(
        naive,
        chrono::Utc,
    ))
}

fn trim_to_max_bytes(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_string();
    }
    let mut start = text.len().saturating_sub(max_bytes);
    while start < text.len() && !text.is_char_boundary(start) {
        start += 1;
    }
    text[start..].to_string()
}

fn trim_lines_to_max_bytes(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_string();
    }
    let mut start = text.len().saturating_sub(max_bytes);
    while start < text.len() && !text.is_char_boundary(start) {
        start += 1;
    }
    if let Some(rel_newline) = text[start..].find('\n') {
        let next = start + rel_newline + 1;
        if next < text.len() {
            return text[next..].to_string();
        }
    }
    text[start..].to_string()
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max_chars).collect();
    out.push_str("...");
    out
}

fn is_sensitive_key_name(key: &str) -> bool {
    matches!(
        key,
        "api_key"
            | "apikey"
            | "api-key"
            | "x-api-key"
            | "token"
            | "access_token"
            | "refresh_token"
            | "id_token"
            | "password"
            | "passwd"
            | "pwd"
            | "secret"
            | "secret_key"
            | "client_secret"
            | "authorization"
            | "qollect_token"
            | "auth_token"
    )
}

fn redact_url_credentials_and_query(word: &str) -> Option<String> {
    let scheme_pos = word.find("://")?;
    let mut result = word.to_string();
    let mut changed = false;

    // Redact embedded userinfo: scheme://user:pass@host -> scheme://[REDACTED]@host
    let authority_start = scheme_pos + 3;
    let authority_end = result[authority_start..]
        .find(|c| matches!(c, '/' | '?' | '#'))
        .map(|i| authority_start + i)
        .unwrap_or(result.len());
    if let Some(at_rel) = result[authority_start..authority_end].rfind('@') {
        let at_abs = authority_start + at_rel;
        result.replace_range(authority_start..at_abs, "[REDACTED]");
        changed = true;
    }

    // Redact sensitive query parameters: ?api_key=...&token=...
    if let Some(q_pos) = result.find('?') {
        let frag_pos = result[q_pos..]
            .find('#')
            .map(|i| q_pos + i)
            .unwrap_or(result.len());
        let query = &result[q_pos + 1..frag_pos];
        let mut query_changed = false;
        let rebuilt: Vec<String> = query
            .split('&')
            .map(|pair| {
                if let Some(eq) = pair.find('=') {
                    let k = pair[..eq].to_ascii_lowercase();
                    if is_sensitive_key_name(&k) {
                        query_changed = true;
                        return format!("{}=[REDACTED]", &pair[..eq]);
                    }
                }
                pair.to_string()
            })
            .collect();
        if query_changed {
            result.replace_range(q_pos + 1..frag_pos, &rebuilt.join("&"));
            changed = true;
        }
    }

    if changed { Some(result) } else { None }
}

fn redact_sensitive_tokens(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut words = input.split_whitespace().peekable();
    let mut first = true;

    while let Some(word) = words.next() {
        if !first {
            out.push(' ');
        }
        first = false;

        let lower = word
            .trim_matches(|c: char| matches!(c, '"' | '\'' | ',' | ';'))
            .to_ascii_lowercase();
        if lower == "bearer" || lower == "basic" {
            out.push_str(if lower == "bearer" { "Bearer" } else { "Basic" });
            if words.peek().is_some() {
                let _ = words.next();
                out.push_str(" [REDACTED]");
            }
            continue;
        }

        if let Some(redacted_url) = redact_url_credentials_and_query(word) {
            out.push_str(&redacted_url);
            continue;
        }

        if let Some((prefix, value)) = split_sensitive_kv(word) {
            out.push_str(prefix);
            if value.is_empty() {
                // Handle `key: <secret>` or `"api_key": "<secret>"` separated by space
                if words.peek().is_some() {
                    let _ = words.next();
                    out.push_str(" [REDACTED]");
                }
            } else {
                out.push_str("[REDACTED]");
            }
            continue;
        }

        let trimmed_punct =
            word.trim_matches(|c: char| matches!(c, '"' | '\'' | ',' | ';' | ')' | '(' | '{' | '}' | '[' | ']'));
        if is_secret_like_token(trimmed_punct) {
            out.push_str("[REDACTED]");
            continue;
        }

        out.push_str(word);
    }

    out
}

fn split_sensitive_kv(word: &str) -> Option<(&str, &str)> {
    let sep_idx = word.find('=').or_else(|| word.find(':'))?;
    let key = word[..sep_idx]
        .trim_matches(|c: char| matches!(c, '"' | '\'' | '(' | '{' | '['))
        .to_ascii_lowercase();
    if !is_sensitive_key_name(key.as_str()) {
        return None;
    }
    let value = &word[sep_idx + 1..];
    Some((&word[..=sep_idx], value))
}

fn is_secret_like_token(token: &str) -> bool {
    if (token.starts_with("sk-") && token.len() >= 16)
        || (token.starts_with("ghp_") && token.len() >= 16)
        || (token.starts_with("github_pat_") && token.len() >= 20)
        || (token.starts_with("glpat-") && token.len() >= 16)
        || (token.starts_with("AIza") && token.len() >= 20)
        || ((token.starts_with("AKIA") || token.starts_with("ASIA"))
            && token.len() == 20
            && token.bytes().all(|b| b.is_ascii_alphanumeric()))
    {
        return true;
    }
    // Generic 3-part JWT (eyJ... . eyJ... . sig)
    if token.starts_with("eyJ") && token.len() >= 36 {
        let mut parts = token.split('.');
        if let (Some(h), Some(p), Some(s), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        {
            return h.len() >= 8 && p.len() >= 8 && s.len() >= 8;
        }
    }
    false
}

pub fn sanitize_log_message(message: &str, max_chars: usize) -> String {
    let single_line: String = message
        .chars()
        .map(|ch| if matches!(ch, '\n' | '\r' | '\t') { ' ' } else { ch })
        .collect();
    let redacted = redact_sensitive_tokens(&single_line);
    truncate_chars(redacted.trim(), max_chars)
}

fn prune_crash_log(path: &Path) {
    let content = match std::fs::read_to_string(path) {
        Ok(v) => v,
        Err(_) => return,
    };
    if content.is_empty() {
        return;
    }

    let cutoff = chrono::Utc::now() - chrono::Duration::hours(CRASH_LOG_RETENTION_HOURS);
    let mut kept = String::new();
    let mut current_entry = String::new();
    let mut current_ts: Option<chrono::DateTime<chrono::Utc>> = None;

    for line in content.lines() {
        if let Some(ts) = parse_entry_timestamp(line) {
            if !current_entry.is_empty() {
                if current_ts.map(|t| t >= cutoff).unwrap_or(true) {
                    kept.push_str(&current_entry);
                }
                current_entry.clear();
            }
            current_ts = Some(ts);
        }
        current_entry.push_str(line);
        current_entry.push('\n');
    }

    if !current_entry.is_empty() && current_ts.map(|t| t >= cutoff).unwrap_or(true) {
        kept.push_str(&current_entry);
    }

    let final_content = trim_to_max_bytes(&kept, CRASH_LOG_MAX_BYTES);
    let _ = std::fs::write(path, final_content);
}

fn prune_runtime_log(path: &Path, now: chrono::DateTime<chrono::Utc>) {
    let content = match std::fs::read_to_string(path) {
        Ok(v) => v,
        Err(_) => return,
    };
    if content.is_empty() {
        return;
    }

    let cutoff = now - chrono::Duration::hours(RUNTIME_LOG_RETENTION_HOURS);
    let mut kept = String::with_capacity(content.len().min(RUNTIME_LOG_MAX_BYTES));

    for line in content.lines() {
        let keep = parse_runtime_line_timestamp(line)
            .map(|ts| ts >= cutoff)
            .unwrap_or(true);
        if keep {
            kept.push_str(line);
            kept.push('\n');
        }
    }

    let final_content = trim_lines_to_max_bytes(&kept, RUNTIME_LOG_MAX_BYTES);
    let _ = std::fs::write(path, final_content);
}

fn append_log_entry(path: &Path, entry: &str) {
    let _guard = log_write_lock().lock();
    write_and_prune_crash_entry(path, entry);
}

fn write_and_prune_crash_entry(path: &Path, entry: &str) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    prune_crash_log(path);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = file.write_all(entry.as_bytes());
        let _ = file.flush();
    }
    prune_crash_log(path);
}

/// Panic-safe crash log writer: avoids self-deadlock if a panic occurs while `LOG_WRITE_LOCK`
/// is already held on the current or another thread.
fn append_panic_log_entry(path: &Path, entry: &str) {
    if let Some(_guard) = log_write_lock().try_lock_for(std::time::Duration::from_millis(200)) {
        write_and_prune_crash_entry(path, entry);
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = file.write_all(entry.as_bytes());
        let _ = file.flush();
    }
}

fn append_runtime_line_to_path(
    path: &Path,
    level: &str,
    module: &str,
    message: &str,
    force_prune: bool,
) {
    let _guard = log_write_lock().lock();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let now = chrono::Utc::now();
    let timestamp = now.format("%Y-%m-%d %H:%M:%S UTC");
    let clean_level = sanitize_log_message(level, 16);
    let clean_module = sanitize_log_message(module, 48);
    let clean_msg = sanitize_log_message(message, MAX_RUNTIME_MSG_CHARS);
    let line = format!(
        "[{}] [{}] [{}] {}\n",
        timestamp, clean_level, clean_module, clean_msg
    );

    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = file.write_all(line.as_bytes());
        let _ = file.flush();
    }

    let oversized = std::fs::metadata(path)
        .map(|m| m.len() as usize > RUNTIME_LOG_MAX_BYTES)
        .unwrap_or(false);
    if force_prune || oversized {
        prune_runtime_log(path, now);
    }
}

/// Write a redacted, single-line diagnostic event to `runtime.log` (7-day / 512KB rotating).
/// Never pass raw clipboard contents or secrets to this function.
pub fn log_runtime(level: &str, module: &str, message: &str) {
    if cfg!(test) {
        return;
    }
    let count = RUNTIME_WRITE_COUNT.fetch_add(1, Ordering::Relaxed) + 1;
    let force_prune = count % RUNTIME_PRUNE_INTERVAL_WRITES == 0;
    let path = runtime_log_path();
    append_runtime_line_to_path(&path, level, module, message, force_prune);
}

/// Record major process lifecycle events (startup, ExitRequested, shutdown, startup warnings)
/// so overnight silent exits or external kills can be distinguished immediately.
pub fn record_lifecycle_event(event: &str, detail: &str) {
    if cfg!(test) {
        return;
    }
    let log_path = crash_log_path();
    let timestamp = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC");
    let clean_detail = sanitize_log_message(detail, 500);
    let entry = format!(
        "=== EVENT {} at {} ===\nPID: {}\nDetail: {}\n\n",
        event,
        timestamp,
        std::process::id(),
        clean_detail
    );
    append_log_entry(&log_path, &entry);
}

/// Record uncaught frontend React ErrorBoundary / window.onerror exceptions into crash.log.
pub fn record_frontend_crash(source: &str, message: &str, stack: &str) {
    let clean_source = sanitize_log_message(source, 80);
    let clean_message = sanitize_log_message(message, 600);
    let redacted_stack: String = stack
        .trim()
        .lines()
        .map(redact_sensitive_tokens)
        .collect::<Vec<_>>()
        .join("\n");
    let clean_stack = truncate_chars(&redacted_stack, MAX_FRONTEND_STACK_CHARS);

    log_runtime(
        "ERROR",
        "frontend",
        &format!("{}: {}", clean_source, clean_message),
    );

    if cfg!(test) {
        return;
    }

    let log_path = crash_log_path();
    let timestamp = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC");
    let entry = format!(
        "=== FRONTEND ERROR at {} ===\nPID: {}\nSource: {}\nMessage: {}\nStack:\n{}\n\n",
        timestamp,
        std::process::id(),
        clean_source,
        clean_message,
        if clean_stack.is_empty() {
            "(no stack)"
        } else {
            &clean_stack
        }
    );
    append_log_entry(&log_path, &entry);
}

fn read_tail_from_path(path: &Path, tail_lines: usize) -> Result<String, String> {
    if !path.exists() {
        return Ok(String::new());
    }
    let content = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let lines: Vec<&str> = content.lines().collect();
    if lines.len() <= tail_lines {
        Ok(content)
    } else {
        Ok(lines[lines.len() - tail_lines..].join("\n"))
    }
}

pub fn crash_log_size_bytes() -> u64 {
    std::fs::metadata(crash_log_path())
        .map(|m| m.len())
        .unwrap_or(0)
}

pub fn runtime_log_size_bytes() -> u64 {
    std::fs::metadata(runtime_log_path())
        .map(|m| m.len())
        .unwrap_or(0)
}

pub fn read_crash_log_tail(tail_lines: usize) -> String {
    read_tail_from_path(&crash_log_path(), tail_lines).unwrap_or_default()
}

pub fn read_runtime_log_tail(tail_lines: usize) -> String {
    read_tail_from_path(&runtime_log_path(), tail_lines).unwrap_or_default()
}

#[cfg(target_os = "windows")]
mod windows_seh {
    use parking_lot::Mutex;
    use std::ffi::c_void;
    use std::io::Write;
    use std::path::PathBuf;
    use std::sync::OnceLock;

    const EXCEPTION_CONTINUE_SEARCH: i32 = 0;

    #[repr(C)]
    struct ExceptionRecord {
        exception_code: u32,
        exception_flags: u32,
        exception_record: *const ExceptionRecord,
        exception_address: *const c_void,
        number_parameters: u32,
    }

    #[repr(C)]
    struct ExceptionPointers {
        exception_record: *const ExceptionRecord,
        context_record: *const c_void,
    }

    type UnhandledExceptionFilter =
        unsafe extern "system" fn(exception_info: *const ExceptionPointers) -> i32;

    extern "system" {
        fn SetUnhandledExceptionFilter(
            lp_top_level_exception_filter: Option<UnhandledExceptionFilter>,
        ) -> Option<UnhandledExceptionFilter>;
    }

    static SEH_LOG_PATH: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();

    fn seh_log_path_slot() -> &'static Mutex<Option<PathBuf>> {
        SEH_LOG_PATH.get_or_init(|| Mutex::new(None))
    }

    unsafe extern "system" fn unhandled_exception_handler(
        exception_info: *const ExceptionPointers,
    ) -> i32 {
        let (code, flags, addr) = if !exception_info.is_null() {
            let rec = (*exception_info).exception_record;
            if !rec.is_null() {
                (
                    (*rec).exception_code,
                    (*rec).exception_flags,
                    (*rec).exception_address as usize,
                )
            } else {
                (0, 0, 0)
            }
        } else {
            (0, 0, 0)
        };

        let log_path = seh_log_path_slot()
            .try_lock()
            .and_then(|guard| guard.clone());
        if let Some(path) = log_path {
            if let Some(parent) = path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            if let Ok(mut file) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&path)
            {
                let timestamp = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC");
                let _ = writeln!(
                    file,
                    "=== SEH CRASH at {} ===\nPID: {}\nExceptionCode: 0x{:08X}\nExceptionFlags: 0x{:08X}\nExceptionAddress: 0x{:016X}\n",
                    timestamp,
                    std::process::id(),
                    code,
                    flags,
                    addr
                );
                let _ = file.flush();
            }
        }

        EXCEPTION_CONTINUE_SEARCH
    }

    pub fn update_log_path(log_path: PathBuf) {
        *seh_log_path_slot().lock() = Some(log_path);
    }

    pub fn install(log_path: PathBuf) {
        update_log_path(log_path);
        unsafe {
            let _ = SetUnhandledExceptionFilter(Some(unhandled_exception_handler));
        }
    }
}

/// Re-align SEH / crash log paths once `init_secure_store(&app_dir)` has established
/// the authoritative application data directory.
pub fn refresh_log_paths() {
    let resolved = crash_log_path();
    #[cfg(target_os = "windows")]
    {
        windows_seh::update_log_path(resolved.clone());
    }
    println!(
        "[CrashLog] Authoritative crash log path refreshed: {}",
        resolved.display()
    );
}

pub fn install_panic_hook() {
    let default_hook = std::panic::take_hook();
    let log_path = crash_log_path();
    println!(
        "[CrashLog] Panic & SEH hooks installed, log path: {}",
        log_path.display()
    );

    #[cfg(target_os = "windows")]
    {
        windows_seh::install(log_path);
    }

    std::panic::set_hook(Box::new(move |info| {
        let timestamp = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC");
        let raw_message = if let Some(s) = info.payload().downcast_ref::<&str>() {
            s.to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "unknown panic".to_string()
        };
        let message = sanitize_log_message(&raw_message, 1000);
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown location".to_string());
        let backtrace = std::backtrace::Backtrace::force_capture();

        let entry = format!(
            "=== CRASH at {} ===\nPID: {}\nMessage: {}\nLocation: {}\nBacktrace:\n{}\n\n",
            timestamp,
            std::process::id(),
            message,
            location,
            backtrace
        );

        let dynamic_log_path = crash_log_path();
        append_panic_log_entry(&dynamic_log_path, &entry);
        default_hook(info);
    }));
}

#[tauri::command]
pub fn get_crash_log(tail_lines: Option<usize>) -> Result<String, String> {
    read_tail_from_path(&crash_log_path(), tail_lines.unwrap_or(200))
}

#[tauri::command]
pub fn clear_crash_log() -> Result<(), String> {
    let _guard = log_write_lock().lock();
    let path = crash_log_path();
    if path.exists() {
        std::fs::write(&path, "").map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn get_runtime_log(tail_lines: Option<usize>) -> Result<String, String> {
    read_tail_from_path(&runtime_log_path(), tail_lines.unwrap_or(200))
}

#[tauri::command]
pub fn clear_runtime_log() -> Result<(), String> {
    let _guard = log_write_lock().lock();
    let path = runtime_log_path();
    if path.exists() {
        std::fs::write(&path, "").map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn report_frontend_error(
    source: String,
    message: String,
    stack: Option<String>,
) -> Result<(), String> {
    record_frontend_crash(&source, &message, stack.as_deref().unwrap_or(""));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_all_crash_and_lifecycle_header_formats() {
        assert!(parse_entry_timestamp("=== CRASH at 2026-12-12 10:20:30 UTC ===").is_some());
        assert!(parse_entry_timestamp("=== SEH CRASH at 2026-12-12 10:20:30 UTC ===").is_some());
        assert!(
            parse_entry_timestamp("=== EVENT STARTUP at 2026-12-12 10:20:30 UTC ===").is_some()
        );
        assert!(
            parse_entry_timestamp("=== FRONTEND ERROR at 2026-12-12 10:20:30 UTC ===").is_some()
        );
        assert!(parse_entry_timestamp("random log line").is_none());
    }

    #[test]
    fn trims_multibyte_utf8_safely_without_panicking() {
        let cn = "中文崩溃日志条目".repeat(20);
        let trimmed = trim_to_max_bytes(&cn, 25);
        assert!(trimmed.len() <= 25);
        assert!(cn.ends_with(&trimmed));

        let lines = "第一行\n第二行中文\n第三行中文\n";
        let trimmed_lines = trim_lines_to_max_bytes(lines, 20);
        assert!(trimmed_lines.len() <= 20);
    }

    #[test]
    fn redacts_secrets_and_flattens_newlines() {
        let raw = "auth failed\nBearer super_secret_jwt_123 api_key=my_key_999 sk-1234567890abcdef1234 password=hunter2";
        let clean = sanitize_log_message(raw, 200);
        assert!(!clean.contains('\n'));
        assert!(!clean.contains("super_secret_jwt_123"));
        assert!(!clean.contains("my_key_999"));
        assert!(!clean.contains("sk-1234567890abcdef1234"));
        assert!(!clean.contains("hunter2"));
        assert!(clean.contains("Bearer [REDACTED]"));
        assert!(clean.contains("api_key=[REDACTED]"));
        assert!(clean.contains("password=[REDACTED]"));
    }

    #[test]
    fn runtime_log_prunes_expired_lines_and_keeps_recent() {
        let temp_path = std::env::temp_dir().join(format!(
            "qollect_runtime_log_test_{}.log",
            uuid::Uuid::new_v4()
        ));
        let old_content = "[2020-01-01 00:00:00 UTC] [INFO] [old] expired entry\n";
        std::fs::write(&temp_path, old_content).unwrap();

        append_runtime_line_to_path(&temp_path, "WARN", "monitor", "fresh warning", true);
        let result = std::fs::read_to_string(&temp_path).unwrap();
        let _ = std::fs::remove_file(&temp_path);

        assert!(!result.contains("expired entry"));
        assert!(result.contains("[WARN] [monitor] fresh warning"));
    }
}
