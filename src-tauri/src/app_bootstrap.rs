use crate::{config, core, crash_log, mcp, ocr, platform, tray};

use crate::commands::ai_commands::*;
use crate::commands::clipboard_commands::*;
use crate::commands::collector_commands::*;
use crate::commands::drag_drop_commands::*;
use crate::commands::email_commands::*;
use crate::commands::export_commands::*;
use crate::commands::general_commands::*;
use crate::commands::http_commands::*;
use crate::commands::input_access_probe_commands::*;
use crate::commands::lock_commands::*;
use crate::commands::mcp_commands::*;
use crate::commands::native_drag_commands::*;
use crate::commands::ocr_commands::*;
use crate::commands::prompt_commands::*;
use crate::commands::share_commands::*;
use crate::chat_context_capture::{start_chat_context_monitor, ChatContextCaptureState};
use crate::copy_on_select::{start_copy_on_select_monitor, CopyOnSelectState};
use crate::core::clipboard_manager::ClipboardManager;
use parking_lot::Mutex;
use crate::repository::clipboard_repo::ClipboardRepository;
use crate::repository::config_repo::ConfigRepository;
use crate::shortcuts::{apply_shortcut_config, ShortcutAction, ShortcutBindingState};
use crate::startup_metrics::StartupMetricsState;
use std::sync::Arc;
use std::time::Instant;
use tauri::Manager;
use tauri_plugin_autostart::ManagerExt;
use tokio::sync::Mutex as TokioMutex;
use crate::window_lifecycle::{
    ensure_main_window, hide_main_window, AppExitState, MAIN_WINDOW_LABEL,
};

struct StartupMeter {
    scope: &'static str,
    started_at: Instant,
    last_mark_at: Instant,
}

impl StartupMeter {
    fn new(scope: &'static str) -> Self {
        let now = Instant::now();
        println!("[Startup:{}] begin", scope);
        Self {
            scope,
            started_at: now,
            last_mark_at: now,
        }
    }

    fn mark(&mut self, stage: &'static str) {
        let now = Instant::now();
        let step_ms = now.duration_since(self.last_mark_at).as_millis();
        let total_ms = now.duration_since(self.started_at).as_millis();
        println!(
            "[Startup:{}] {} (+{} ms, total {} ms)",
            self.scope, stage, step_ms, total_ms
        );
        self.last_mark_at = now;
    }
}

fn overlap_area(a: (i32, i32, i32, i32), b: (i32, i32, i32, i32)) -> i64 {
    let ax2 = a.0 + a.2;
    let ay2 = a.1 + a.3;
    let bx2 = b.0 + b.2;
    let by2 = b.1 + b.3;

    let x_overlap = (ax2.min(bx2) - a.0.max(b.0)).max(0) as i64;
    let y_overlap = (ay2.min(by2) - a.1.max(b.1)).max(0) as i64;
    x_overlap * y_overlap
}

fn choose_window_position_near_cursor(
    cursor_x: i32,
    cursor_y: i32,
    win_w: i32,
    win_h: i32,
    scr_x: i32,
    scr_y: i32,
    scr_w: i32,
    scr_h: i32,
) -> (i32, i32) {
    let gap = 18;
    let avoid_rect = (cursor_x - 150, cursor_y - 38, 300, 84);

    let max_x = scr_x + (scr_w - win_w).max(0);
    let max_y = scr_y + (scr_h - win_h).max(0);

    let candidates = [
        (cursor_x + gap, cursor_y + gap),
        (cursor_x + gap, cursor_y - win_h - gap),
        (cursor_x - win_w - gap, cursor_y + gap),
        (cursor_x - win_w - gap, cursor_y - win_h - gap),
        (cursor_x + gap, cursor_y - (win_h / 2)),
        (cursor_x - win_w - gap, cursor_y - (win_h / 2)),
    ];

    let mut best = (scr_x, scr_y);
    let mut best_score = (i64::MAX, i64::MAX, i64::MAX);

    for (raw_x, raw_y) in candidates {
        let x = raw_x.clamp(scr_x, max_x);
        let y = raw_y.clamp(scr_y, max_y);

        let win_rect = (x, y, win_w, win_h);
        let overlap = overlap_area(win_rect, avoid_rect);
        let clamp_penalty = (x - raw_x).abs() as i64 + (y - raw_y).abs() as i64;
        let proximity = ((x - cursor_x).abs() + (y - cursor_y).abs()) as i64;

        let score = (overlap, clamp_penalty, proximity);
        if score < best_score {
            best = (x, y);
            best_score = score;
        }
    }

    best
}

fn show_main_window_near_cursor(app: &tauri::AppHandle) {
    crate::window_lifecycle::record_external_active_window();
    let window = match ensure_main_window(app) {
        Ok(window) => window,
        Err(error) => {
            eprintln!(
                "[MainWindow] failed to ensure main window for shortcut show: {}",
                error
            );
            return;
        }
    };

    // Unminimize before reading outer_size/setting position so Windows doesn't report
    // the minimized (-32000, -32000) / 160x28 bounds.
    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }

    if let Ok(size) = window.outer_size() {
        let cursor = platform::cursor::get_cursor_position();
        let mon = window
            .available_monitors()
            .ok()
            .and_then(|monitors| {
                monitors.into_iter().find(|m| {
                    let pos = m.position();
                    let sz = m.size();
                    let right = pos.x + sz.width as i32;
                    let bottom = pos.y + sz.height as i32;
                    cursor.x >= pos.x && cursor.x < right && cursor.y >= pos.y && cursor.y < bottom
                })
            })
            .or_else(|| window.current_monitor().ok().flatten())
            .or_else(|| window.primary_monitor().ok().flatten());

        let (scr_x, scr_y, scr_w, scr_h) = if let Some(m) = mon {
            let work_area = m.work_area();
            (
                work_area.position.x,
                work_area.position.y,
                work_area.size.width as i32,
                work_area.size.height as i32,
            )
        } else {
            (0, 0, 3840, 2160)
        };

        let win_w = size.width as i32;
        let win_h = size.height as i32;

        let (x, y) = choose_window_position_near_cursor(
            cursor.x, cursor.y, win_w, win_h, scr_x, scr_y, scr_w, scr_h,
        );

        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    }

    let _ = window.show();
    let _ = window.set_focus();
}

fn toggle_main_window_from_shortcut(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
            let is_visible = window.is_visible().unwrap_or(false);
            let is_minimized = window.is_minimized().unwrap_or(false);

            if is_visible && !is_minimized {
                hide_main_window(&app);
                return;
            }
        }

        show_main_window_near_cursor(&app);
    });
}

fn log_runtime_diagnostics(stage: &str, snapshot: &RuntimeDiagnosticsSnapshot) {
    let app_mb = snapshot.app_memory_bytes as f64 / 1024.0 / 1024.0;
    let webview_mb = snapshot.webview2_memory_bytes_total as f64 / 1024.0 / 1024.0;

    println!(
        "[RuntimeDiag:{}] app_pid={} app_mem_mb={:.1} descendants={} webview2_count={} webview2_mem_mb={:.1} windows={}",
        stage,
        snapshot.app_pid,
        app_mb,
        snapshot.descendant_process_count,
        snapshot.webview2_process_count,
        webview_mb,
        snapshot.windows.len()
    );

    if let Some(browser_host_pid) = snapshot.webview2_browser_host_pid {
        println!(
            "[RuntimeDiag:{}] webview2 browser_host_pid={}",
            stage, browser_host_pid
        );
    }

    for role in &snapshot.webview2_role_summary {
        println!(
            "[RuntimeDiag:{}] webview2 role={} count={} mem_mb={:.1} vmem_mb={:.1}",
            stage,
            role.role,
            role.process_count,
            role.memory_bytes_total as f64 / 1024.0 / 1024.0,
            role.virtual_memory_bytes_total as f64 / 1024.0 / 1024.0
        );
    }

    for p in snapshot.webview2_processes.iter().take(10) {
        println!(
            "[RuntimeDiag:{}] webview2 pid={} parent={:?} role={} role_source={} role_confidence={} utility_sub_type={:?} mem_mb={:.1} vmem_mb={:.1} cpu={:.1} exe={:?} cmd={}",
            stage,
            p.pid,
            p.parent_pid,
            p.process_role,
            p.role_source,
            p.role_confidence,
            p.utility_sub_type,
            p.memory_bytes as f64 / 1024.0 / 1024.0,
            p.virtual_memory_bytes as f64 / 1024.0 / 1024.0,
            p.cpu_usage_percent,
            p.exe_path,
            p.command_line_preview
        );
    }

    for w in snapshot
        .windows
        .iter()
        .filter(|w| w.visible || !w.title.is_empty())
    {
        println!(
            "[RuntimeDiag:{}] window handle={} visible={} size={}x{} pos=({}, {}) title={}",
            stage, w.handle, w.visible, w.width, w.height, w.x, w.y, w.title
        );
    }
}

/// Wrap Tauri's generated IPC invoke handler with our authoritative default-deny `AppLockState` gate.
fn wrap_locked_invoke_handler<F>(
    inner_handler: F,
) -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static
where
    F: Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
{
    move |invoke: tauri::ipc::Invoke<tauri::Wry>| {
        let allowed =
            core::app_lock::is_command_allowed_while_locked(invoke.message.command());
        if !allowed {
            let locked_err = match invoke
                .message
                .webview_ref()
                .try_state::<Arc<core::app_lock::AppLockState>>()
            {
                Some(lock_state) => lock_state.ensure_unlocked().err(),
                None => Some("APP_LOCKED: Application lock state unavailable".to_string()),
            };
            if let Some(err) = locked_err {
                invoke.resolver.reject(err);
                return true;
            }
        }
        inner_handler(invoke)
    }
}

pub fn run() {
    crash_log::install_panic_hook();
    crash_log::record_lifecycle_event(
        "STARTUP",
        &format!(
            "version={}, args={:?}",
            env!("CARGO_PKG_VERSION"),
            std::env::args().skip(1).collect::<Vec<_>>()
        ),
    );

    let startup_metrics = Arc::new(StartupMetricsState::new());
    let startup_metrics_for_setup = startup_metrics.clone();

    // Keep WebView2 flags strictly limited to safe background-noise reduction.
    // Do NOT cap V8 heap to 64MB or force aggressive memory pressure / disable hang-monitor,
    // which previously caused silent renderer OOM crashes during long-running / overnight sessions.
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", [
        "--disable-features=MediaRouter,WebRtcHideLocalIpsWithMdns,AutofillServerCommunication,InterestFeedContentSuggestions,Translate,OptimizationHints,ServiceWorkerPaymentApps,WebPayments,WebOTP,IdleDetection,WebUSB,WebBluetooth",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-domain-reliability",
        "--no-pings",
        "--disable-speech-api",
        "--disable-client-side-phishing-detection",
        "--disable-sync",
        "--disable-translate",
        "--disable-default-apps",
        "--disable-extensions",
        "--disable-popup-blocking",
        "--disable-prompt-on-repost",
    ].join(" "));

    tauri::Builder::default()
        .manage(AppExitState::default())
        .manage(startup_metrics)
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let app_handle = app.clone();
            tauri::async_runtime::spawn(async move {
                match ensure_main_window(&app_handle) {
                    Ok(window) => {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                        println!(
                            "[SingleInstance] detected duplicate launch and focused existing window"
                        );
                    }
                    Err(error) => {
                        eprintln!(
                            "[SingleInstance] failed to focus main window on duplicate launch: {}",
                            error
                        );
                    }
                }
            });
        }))
        .setup(move |app| {
            let mut setup_meter = StartupMeter::new("setup");
            let app_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to get app data directory");
            setup_meter.mark("resolve_app_dir");

            println!("App data directory: {:?}", app_dir);

            std::fs::create_dir_all(&app_dir).expect("Failed to create app directory");
            config::secure_store::init_secure_store(&app_dir);
            crash_log::refresh_log_paths();
            setup_meter.mark("ensure_app_dir");

            let db_path = app_dir.join("qollect.db");
            println!("Database path: {:?}", db_path);

            // Verify main window is available during setup.
            if let Some(_window) = app.get_webview_window("main") {
                println!("[Window] main window is ready");
            } else {
                eprintln!("[Window] warning: failed to get main window in setup");
            }

            // Restore database file header during startup (with retry, never panic-abort).
            if let Err(err) = core::db_obfuscate::deobfuscate_db(&db_path) {
                eprintln!("[Startup] DB deobfuscate warning: {}", err);
                crash_log::record_lifecycle_event("STARTUP_DB_DEOBFUSCATE_WARN", &err);
            }
            setup_meter.mark("db_deobfuscate");

            let app_handle_for_shortcuts = app.app_handle().clone();
            let shortcut_binding_state = Arc::new(ShortcutBindingState::default());
            let shortcut_binding_state_for_setup = shortcut_binding_state.clone();
            let startup_metrics_for_core_init = startup_metrics_for_setup.clone();
            let startup_general_config = tauri::async_runtime::block_on(async move {
                let mut init_meter = StartupMeter::new("core_init");
                // Retry DB open with backoff to survive transient boot/antivirus file locks.
                let mut repo_result = None;
                let mut last_db_err = String::new();
                for attempt in 1..=6usize {
                    if attempt > 1 {
                        if let Err(err) = core::db_obfuscate::deobfuscate_db(&db_path) {
                            eprintln!("[Startup] DB deobfuscate retry warning (attempt {}): {}", attempt, err);
                        }
                    }
                    match ClipboardRepository::new(db_path.clone()).await {
                        Ok(repo) => {
                            repo_result = Some(repo);
                            break;
                        }
                        Err(e) => {
                            last_db_err = e.to_string();
                            eprintln!(
                                "[Startup] Failed to open DB (attempt {}/6): {}",
                                attempt, last_db_err
                            );
                            if attempt < 6 {
                                tokio::time::sleep(std::time::Duration::from_millis(
                                    250 * attempt as u64,
                                ))
                                .await;
                            }
                        }
                    }
                }
                let repository = repo_result.unwrap_or_else(|| {
                    crash_log::record_lifecycle_event("STARTUP_DB_FATAL", &last_db_err);
                    panic!("Failed to initialize database after retries: {}", last_db_err)
                });
                init_meter.mark("open_repository");

                println!("[DB] initialized");

                // Initialize config repository.
                let config_repo = Arc::new(ConfigRepository::new(repository.pool().clone()));
                if let Err(e) = config_repo.init_table().await {
                    let msg = format!("Failed to initialize config table: {}", e);
                    crash_log::record_lifecycle_event("STARTUP_CONFIG_TABLE_FATAL", &msg);
                    panic!("{}", msg);
                }
                println!("Config repository initialized");
                init_meter.mark("init_config_repo");

                let platform = platform::create_platform().unwrap_or_else(|e| {
                    let msg = format!("Failed to initialize clipboard platform: {}", e);
                    crash_log::record_lifecycle_event("STARTUP_PLATFORM_FATAL", &msg);
                    panic!("{}", msg);
                });
                init_meter.mark("create_platform");

                // Load startup configs independently so a single corrupted config row degrades
                // cleanly to defaults instead of crashing the entire process at startup.
                let (
                    ai_config_res,
                    ocr_config_res,
                    mcp_config_res,
                    general_config_res,
                    email_config_res,
                ) = tokio::join!(
                    config_repo.load_ai_config(),
                    config_repo.load_ocr_config(),
                    config_repo.load_mcp_config(),
                    config_repo.load_general_config(),
                    config_repo.load_email_relay_config()
                );
                let ai_config_opt = ai_config_res.unwrap_or_else(|e| {
                    eprintln!("[Startup] load_ai_config failed, using default: {}", e);
                    crash_log::record_lifecycle_event("STARTUP_CONFIG_WARN", &format!("ai_config: {}", e));
                    None
                });
                let ocr_config_opt = ocr_config_res.unwrap_or_else(|e| {
                    eprintln!("[Startup] load_ocr_config failed, using default: {}", e);
                    crash_log::record_lifecycle_event("STARTUP_CONFIG_WARN", &format!("ocr_config: {}", e));
                    None
                });
                let (mcp_config_opt, mcp_config_load_failed) = match mcp_config_res {
                    Ok(opt) => (opt, false),
                    Err(e) => {
                        eprintln!("[Startup] load_mcp_config failed, using default without overwriting DB: {}", e);
                        crash_log::record_lifecycle_event("STARTUP_CONFIG_WARN", &format!("mcp_config: {}", e));
                        (None, true)
                    }
                };
                let (general_config_opt, general_config_load_failed) = match general_config_res {
                    Ok(opt) => (opt, false),
                    Err(e) => {
                        eprintln!("[Startup] load_general_config failed, failing closed without overwriting DB: {}", e);
                        crash_log::record_lifecycle_event("STARTUP_CONFIG_WARN", &format!("general_config: {}", e));
                        (None, true)
                    }
                };
                let email_config_opt = email_config_res.unwrap_or_else(|e| {
                    eprintln!("[Startup] load_email_relay_config failed, using default: {}", e);
                    crash_log::record_lifecycle_event("STARTUP_CONFIG_WARN", &format!("email_config: {}", e));
                    None
                });
                init_meter.mark("load_startup_configs");
                let is_first_run_general_config = !general_config_load_failed && general_config_opt.is_none();
                let general_config = general_config_opt.unwrap_or_default();
                if is_first_run_general_config {
                    if let Err(error) = config_repo.save_general_config(&general_config).await {
                        eprintln!(
                            "[Config] failed to persist first-run general config defaults: {}",
                            error
                        );
                    }
                }

                let ai_config = ai_config_opt.unwrap_or_default();
                println!("AI config loaded: enabled={}", ai_config.enabled);

                let ai_config_arc = Arc::new(Mutex::new(ai_config.clone()));
                let ai_state = AIState {
                    config: ai_config_arc.clone(),
                    config_repo: config_repo.clone(),
                };

                // OCR config.
                let ocr_config = ocr_config_opt.unwrap_or_default();
                println!(
                    "OCR config loaded: enabled={}, provider={:?}",
                    ocr_config.enabled, ocr_config.current_provider
                );

                // OCR service container.
                let ocr_service_arc = Arc::new(Mutex::new(None));
                let ocr_state = OcrState {
                    service: ocr_service_arc.clone(),
                    config_repo: config_repo.clone(),
                };

                // Fail closed if general_config failed to load so a transient DB/decode error
                // can never bypass an existing lock password.
                let app_lock_state = Arc::new(core::app_lock::AppLockState::new(
                    general_config_load_failed || general_config.lock_password_hash.is_some(),
                ));
                platform::clipboard_trait::set_ignore_sensitive_clipboard(
                    general_config.ignore_sensitive_clipboard_enabled,
                );

                // MCP config.
                let is_first_run_mcp_config = !mcp_config_load_failed && mcp_config_opt.is_none();
                let mut mcp_config = mcp_config_opt.unwrap_or_default();
                let generated_mcp_token = mcp_config.ensure_auth_token();
                if !mcp_config_load_failed && (is_first_run_mcp_config || generated_mcp_token) {
                    if let Err(error) = config_repo.save_mcp_config(&mcp_config).await {
                        eprintln!(
                            "[MCP] failed to persist auto-generated auth token: {}",
                            error
                        );
                    }
                }
                println!("MCP config loaded: enabled={}", mcp_config.enabled);

                let mcp_config_arc = Arc::new(TokioMutex::new(mcp_config.clone()));

                // Clone app_dir for MCP server usage.
                let app_dir_for_mcp = app_dir.clone();

                let manager = Arc::new(ClipboardManager::new(
                    platform,
                    repository,
                    config_repo.clone(),
                    app_dir,
                    ai_config_arc,
                    ocr_service_arc,
                    app.app_handle().clone(),
                    app_lock_state.clone(),
                ));

                let drag_out_backend = platform::drag_out::create_drag_out_backend();
                init_meter.mark("create_drag_out_backend");

                // Start MCP server if enabled.
                let mcp_server_slot = if mcp_config.enabled {
                    let mcp_server = Arc::new(mcp::McpServer::new(
                        mcp_config_arc.clone(),
                        manager.clone(),
                        app_lock_state.clone(),
                        app_dir_for_mcp.clone(),
                    ));

                    let server_clone = mcp_server.clone();
                    tokio::spawn(async move {
                        if let Err(e) = server_clone.start().await {
                            eprintln!("[MCP] server startup failed: {}", e);
                            crash_log::log_runtime("ERROR", "mcp", &format!("server startup failed: {}", e));
                        }
                    });

                    println!("[MCP] server started");
                    Arc::new(TokioMutex::new(Some(mcp_server)))
                } else {
                    Arc::new(TokioMutex::new(None))
                };
                let mcp_state = McpState {
                    config: mcp_config_arc.clone(),
                    config_repo: config_repo.clone(),
                    server: mcp_server_slot,
                    lifecycle_lock: Arc::new(TokioMutex::new(())),
                    clipboard_manager: manager.clone(),
                    lock_state: app_lock_state.clone(),
                    app_dir: app_dir_for_mcp,
                };
                init_meter.mark("prepare_mcp_state");

                let ocr_service_slot = ocr_state.service.clone();
                if ocr_config.enabled {
                    let ocr_config_for_prewarm = ocr_config.clone();
                    let manager_for_prewarm = manager.clone();
                    tokio::spawn(async move {
                        let started = Instant::now();
                        match ocr::OcrService::new(ocr_config_for_prewarm) {
                            Ok(service) => {
                                let provider = service.provider_name().to_string();
                                *ocr_service_slot.lock() = Some(service.clone());
                                manager_for_prewarm.update_ocr_service(Some(service));
                                println!(
                                    "[Startup:ocr_prewarm] ready in {} ms (provider={})",
                                    started.elapsed().as_millis(),
                                    provider
                                );
                            }
                            Err(error) => {
                                eprintln!("[Startup:ocr_prewarm] failed: {}", error);
                                crash_log::log_runtime("WARN", "ocr", &format!("startup prewarm failed: {}", error));
                            }
                        }
                    });
                }

                app.manage(manager.clone());
                app.manage(app_lock_state.clone());
                let input_capture_state = Arc::new(InputCaptureState::new(
                    general_config.input_capture_enabled,
                ));
                app.manage(input_capture_state.clone());
                let chat_context_capture_state = Arc::new(ChatContextCaptureState::new(
                    general_config.chat_context_capture_enabled,
                    general_config.chat_context_capture_mode.clone(),
                ));
                app.manage(chat_context_capture_state.clone());
                let copy_on_select_state = Arc::new(CopyOnSelectState::new(
                    general_config.copy_on_select_enabled,
                    general_config.copy_on_select_double_click_enabled,
                    general_config.copy_on_select_smart_replace_enabled,
                    general_config.copy_on_select_key_fallback_enabled,
                    manager.paused.clone(),
                    app_lock_state.clone(),
                ));
                app.manage(copy_on_select_state.clone());
                app.manage(drag_out_backend);
                app.manage(ai_state);
                app.manage(ocr_state);
                app.manage(mcp_state);
                app.manage(shortcut_binding_state_for_setup);

                let share_state = ShareState::new(config_repo.clone());
                app.manage(share_state);
                let email_config = email_config_opt.unwrap_or_default();
                let email_config_arc = Arc::new(Mutex::new(email_config));
                let email_state = EmailState::new(email_config_arc, config_repo.clone());
                app.manage(email_state);

                init_meter.mark("register_states");
                startup_metrics_for_core_init.mark_core_init_complete();

                let manager_for_monitor = manager.clone();
                tokio::spawn(async move {
                    println!("Starting clipboard monitoring...");
                    crash_log::log_runtime("INFO", "clipboard", "starting clipboard monitor");
                    if let Err(error) = manager_for_monitor.start_monitoring().await {
                        eprintln!("Failed to start clipboard monitoring: {}", error);
                        crash_log::log_runtime(
                            "ERROR",
                            "clipboard",
                            &format!("failed to start clipboard monitoring: {}", error),
                        );
                    }
                });
                start_input_capture_monitor(manager.clone(), input_capture_state);
                start_chat_context_monitor(manager.clone(), chat_context_capture_state);
                start_copy_on_select_monitor(copy_on_select_state);
                crate::window_lifecycle::start_external_window_tracker();
                init_meter.mark("spawn_clipboard_monitor");
                startup_metrics_for_core_init.mark_monitor_spawn_complete();
                (general_config, is_first_run_general_config)
            });

            setup_meter.mark("setup_complete");
            startup_metrics_for_setup.mark_setup_complete();

            let (startup_general_config, is_first_run_general_config) = startup_general_config;

            if is_first_run_general_config && startup_general_config.autostart_enabled {
                match app_handle_for_shortcuts.autolaunch().is_enabled() {
                    Ok(true) => {}
                    Ok(false) => {
                        if let Err(error) = app_handle_for_shortcuts.autolaunch().enable() {
                            eprintln!("[Autostart] Failed to enable first-run autostart: {}", error);
                        } else {
                            println!("[Autostart] Enabled by first-run default");
                        }
                    }
                    Err(error) => {
                        eprintln!(
                            "[Autostart] Failed to query first-run autostart state: {}",
                            error
                        );
                    }
                }
            }

            // Register global shortcuts
            #[cfg(desktop)]
            {
                use tauri_plugin_global_shortcut::ShortcutState;

                let app_handle = app_handle_for_shortcuts.clone();
                let shortcut_binding_state_for_handler = shortcut_binding_state.clone();
                let plugin_result = app_handle.plugin(
                    tauri_plugin_global_shortcut::Builder::new()
                        .with_handler(move |app, shortcut, event| {
                            if event.state != ShortcutState::Pressed {
                                return;
                            }

                            match shortcut_binding_state_for_handler
                                .action_for_shortcut_id(shortcut.id())
                            {
                                ShortcutAction::ToggleWindow => {
                                    toggle_main_window_from_shortcut(app.clone());
                                }
                                ShortcutAction::None => {}
                            }
                        })
                        .build(),
                );

                if let Err(error) = plugin_result {
                    eprintln!(
                        "[Shortcut] Global shortcut plugin initialization failed. Continue without global shortcuts: {}",
                        error
                    );
                    crash_log::log_runtime(
                        "WARN",
                        "shortcut",
                        &format!("global shortcut plugin init failed: {}", error),
                    );
                } else {
                    shortcut_binding_state.mark_plugin_ready();
                    if let Err(error) = apply_shortcut_config(
                        &app_handle,
                        &shortcut_binding_state,
                        &startup_general_config,
                    ) {
                        eprintln!(
                            "[Shortcut] Failed to apply startup shortcut config: {}",
                            error
                        );
                        crash_log::log_runtime(
                            "WARN",
                            "shortcut",
                            &format!("failed to apply startup shortcut config: {}", error),
                        );
                    }
                }
                setup_meter.mark("register_global_shortcuts");
            }

            // Setup system tray
            tray::setup_tray(&app_handle_for_shortcuts, Some(&startup_general_config.language))?;
            setup_meter.mark("setup_tray");

            // Sync autostart state with system: DB config is the single source of truth for user intent!
            let app_for_autostart = app_handle_for_shortcuts.clone();
            tauri::async_runtime::spawn(async move {
                if let Some(ai_state) = app_for_autostart.try_state::<AIState>() {
                    if let Ok(Some(config)) = ai_state.config_repo.load_general_config().await {
                        let autolaunch = app_for_autostart.autolaunch();
                        if let Ok(is_enabled) = autolaunch.is_enabled() {
                            if config.autostart_enabled && !is_enabled {
                                println!("[Autostart] Reconciling system state to match DB: enabling autolaunch (refreshing executable path)...");
                                if let Err(e) = autolaunch.enable() {
                                    eprintln!("[Autostart] Failed to enable autolaunch during sync: {}", e);
                                }
                            } else if !config.autostart_enabled && is_enabled {
                                println!("[Autostart] Reconciling system state to match DB: disabling autolaunch...");
                                if let Err(e) = autolaunch.disable() {
                                    eprintln!("[Autostart] Failed to disable autolaunch during sync: {}", e);
                                }
                            }
                        }
                    }
                }
            });

            // Pre-warm Jieba Chinese tokenizer dictionary off the UI/async threads so the
            // very first search query never stalls waiting for dictionary initialization.
            tauri::async_runtime::spawn(async {
                let _ = tokio::task::spawn_blocking(crate::core::tokenizer::prewarm).await;
            });

            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(1800)).await;
                if let Ok(snapshot_early) =
                    tokio::task::spawn_blocking(collect_runtime_diagnostics_snapshot).await
                {
                    log_runtime_diagnostics("t+1.8s", &snapshot_early);
                }

                tokio::time::sleep(std::time::Duration::from_millis(6200)).await;
                if let Ok(snapshot_settled) =
                    tokio::task::spawn_blocking(collect_runtime_diagnostics_snapshot).await
                {
                    log_runtime_diagnostics("t+8.0s", &snapshot_settled);
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            // Intercept close on main window: hide to tray instead
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == MAIN_WINDOW_LABEL {
                    if cfg!(debug_assertions) {
                        println!(
                            "[Shutdown] Main window close requested in debug mode, exiting app"
                        );
                        window.app_handle().exit(0);
                        return;
                    }

                    api.prevent_close();
                    let app_handle = window.app_handle().clone();
                    hide_main_window(&app_handle);
                }
            }
        })
        .invoke_handler(wrap_locked_invoke_handler(tauri::generate_handler![
            get_recent_items,
            get_recent_items_light,
            get_more_items,
            get_workbenches,
            create_workbench,
            rename_workbench,
            delete_workbench,
            get_workbench_pinned_items,
            reorder_workbench_pinned_items,
            get_collection_favorite_items,
            reorder_collection_favorite_items,
            get_item_by_id,
            copy_item,
            copy_plain_text,
            update_item,
            update_item_code_language,
            delete_item,
            toggle_pin_item,
            pin_item,
            get_ai_config,
            update_ai_config,
            generate_ai_tags,
            translate_clipboard_item,
            test_ai_connection,
            get_ai_models,
            get_default_ai_model,
            fetch_remote_models,
            init_ocr_service,
            get_ocr_config,
            update_ocr_config,
            recognize_image,
            recognize_and_update,
            check_ocr_available,
            test_ocr_config,
            get_ocr_providers,
            add_clipboard_item_manual,
            add_image_file,
            start_native_file_drag,
            start_native_text_drag,
            toggle_favorite_item,
            open_item,
            open_url,
            try_paste_foreground,
            reveal_in_folder,
            save_image_as,
            search_items,
            search_item_ids,
            get_user_tags,
            get_items_by_date_range,
            get_history_group_counts,
            generate_timeline_summary,
            run_prompt_assistant_task,
            run_custom_ai_action,
            get_mcp_config,
            get_mcp_port,
            update_mcp_config,
            test_mcp_connection,
            shutdown_mcp_server,
            get_mcp_current_port,
            get_general_config,
            update_general_config,
            prepare_for_relaunch,
            was_launched_minimized,
            probe_focused_text,
            crate::chat_context_capture::probe_and_send_chat_context,
            get_collector_config,
            update_collector_config,
            test_collector_connection,
            get_collector_upload_status,
            sync_collector_items,
            get_startup_metrics,
            get_runtime_diagnostics,
            get_health_report,
            open_devtools,
            toggle_devtools,
            open_external_url,
            send_http_request,
            has_lock_password,
            get_lock_status,
            lock_app,
            verify_lock_password,
            set_lock_password,
            reset_all_data,
            export_data,
            import_data,
            clear_all_data,
            clear_recent_day_data,
            get_share_config,
            update_share_config,
            get_item_share_data,
            generate_qr,
            preview_file,
            open_file_path,
            reveal_file_path,
            get_email_relay_config,
            update_email_relay_config,
            test_email_relay_connection,
            send_clipboard_item_via_email,
            crash_log::get_crash_log,
            crash_log::clear_crash_log,
            crash_log::get_runtime_log,
            crash_log::clear_runtime_log,
            crash_log::report_frontend_error,
        ]))
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            match event {
                tauri::RunEvent::ExitRequested { code, api, .. } => {
                    if cfg!(debug_assertions) {
                        println!("[Shutdown] Exit requested in debug mode, allowing app exit");
                        return;
                    }

                    let user_requested_exit = app
                        .try_state::<AppExitState>()
                        .map(|state| state.is_user_requested_exit())
                        .unwrap_or(false);
                    // Only suppress implicit background exit when all windows have been closed
                    // (`webview_windows().is_empty()`). When the main window still exists (hidden
                    // or visible), an ExitRequested with code == None comes from explicit OS/user
                    // termination (macOS Cmd+Q, Dock Quit, OS logout) and must not be blocked.
                    let no_windows_remaining = app.webview_windows().is_empty();
                    if code.is_none() && !user_requested_exit && no_windows_remaining {
                        api.prevent_exit();
                        println!("[Shutdown] Exit requested without explicit quit, keeping app alive");
                        crash_log::record_lifecycle_event(
                            "EXIT_REQUESTED_PREVENTED",
                            "RunEvent::ExitRequested arrived with no windows remaining; kept alive",
                        );
                    } else {
                        crash_log::record_lifecycle_event(
                            "EXIT_REQUESTED_ALLOWED",
                            &format!(
                                "Exit allowed (code={:?}, user_requested={}, windows_empty={})",
                                code, user_requested_exit, no_windows_remaining
                            ),
                        );
                    }
                }
                tauri::RunEvent::Exit => {
                    println!("[Shutdown] Application exiting");
                    crash_log::record_lifecycle_event("RUN_EVENT_EXIT", "Tauri RunEvent::Exit triggered");
                    tray::perform_shutdown(app);
                }
                _ => {}
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn choose_window_position_keeps_window_within_screen_bounds_and_avoids_cursor() {
        let (x, y) = choose_window_position_near_cursor(500, 400, 800, 600, 0, 0, 1920, 1080);
        assert!(x >= 0 && x + 800 <= 1920);
        assert!(y >= 0 && y + 600 <= 1080);

        // Near bottom-right corner: must clamp cleanly within monitor bounds.
        let (cx, cy) = choose_window_position_near_cursor(1900, 1060, 800, 600, 0, 0, 1920, 1080);
        assert!(cx >= 0 && cx + 800 <= 1920);
        assert!(cy >= 0 && cy + 600 <= 1080);
    }
}
