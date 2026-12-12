use std::io::Write;
use std::path::PathBuf;

const CRASH_LOG_RETENTION_HOURS: i64 = 24 * 7; // Keep 7 days of crash & lifecycle history
const CRASH_LOG_MAX_BYTES: usize = 512 * 1024;

fn crash_log_path() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(appdata)
            .join("com.qollect.clipboard")
            .join("crash.log")
    }
    #[cfg(target_os = "linux")]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home).join(".local/share/com.qollect.clipboard/crash.log")
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home).join("Library/Application Support/com.qollect.clipboard/crash.log")
    }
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

fn prune_crash_log(path: &PathBuf) {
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

fn append_log_entry(path: &PathBuf, entry: &str) {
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

/// Record major process lifecycle events (startup, ExitRequested, shutdown, startup warnings)
/// so overnight silent exits or external kills can be distinguished immediately.
pub fn record_lifecycle_event(event: &str, detail: &str) {
    let log_path = crash_log_path();
    let timestamp = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC");
    let entry = format!(
        "=== EVENT {} at {} ===\nPID: {}\nDetail: {}\n\n",
        event,
        timestamp,
        std::process::id(),
        detail
    );
    append_log_entry(&log_path, &entry);
}

#[cfg(target_os = "windows")]
mod windows_seh {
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

    static SEH_LOG_PATH: OnceLock<PathBuf> = OnceLock::new();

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

        if let Some(path) = SEH_LOG_PATH.get() {
            if let Some(parent) = path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            if let Ok(mut file) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(path)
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

    pub fn install(log_path: PathBuf) {
        let _ = SEH_LOG_PATH.set(log_path);
        unsafe {
            let _ = SetUnhandledExceptionFilter(Some(unhandled_exception_handler));
        }
    }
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
        windows_seh::install(log_path.clone());
    }

    std::panic::set_hook(Box::new(move |info| {
        let timestamp = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC");
        let message = if let Some(s) = info.payload().downcast_ref::<&str>() {
            s.to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "unknown panic".to_string()
        };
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

        append_log_entry(&log_path, &entry);
        default_hook(info);
    }));
}

#[tauri::command]
pub fn get_crash_log(tail_lines: Option<usize>) -> Result<String, String> {
    let path = crash_log_path();
    if !path.exists() {
        return Ok(String::new());
    }
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let n = tail_lines.unwrap_or(200);
    let lines: Vec<&str> = content.lines().collect();
    if lines.len() <= n {
        Ok(content)
    } else {
        Ok(lines[lines.len() - n..].join("\n"))
    }
}

#[tauri::command]
pub fn clear_crash_log() -> Result<(), String> {
    let path = crash_log_path();
    if path.exists() {
        std::fs::write(&path, "").map_err(|e| e.to_string())?;
    }
    Ok(())
}
