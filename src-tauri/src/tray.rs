use parking_lot::Mutex;
use std::sync::Arc;
use tauri::{
    image::Image,
    menu::{MenuBuilder, MenuItemBuilder},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager,
};

use crate::core::clipboard_manager::ClipboardManager;
use crate::window_lifecycle::{
    ensure_main_window, hide_main_window, AppExitState, MAIN_WINDOW_LABEL,
};

/// Shared tray language state so menu event handlers always use the latest language.
pub struct TrayLanguage(pub Mutex<String>);

/// Detect the OS UI language and map it to our supported language codes.
pub(crate) fn get_system_language() -> String {
    static CACHED_SYSTEM_LANG: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    CACHED_SYSTEM_LANG
        .get_or_init(|| {
            if let Some(lang) = detect_os_language() {
                return lang;
            }
            // Fallback: LANG / LANGUAGE env vars (Linux, some CI environments)
            if let Ok(val) = std::env::var("LANG").or_else(|_| std::env::var("LANGUAGE")) {
                let lower = val.to_lowercase();
                if lower.starts_with("zh") {
                    return "zh-CN".to_string();
                }
            }
            "en-US".to_string()
        })
        .clone()
}

#[cfg(target_os = "windows")]
fn detect_os_language() -> Option<String> {
    extern "system" {
        fn GetUserDefaultUILanguage() -> u16;
    }
    let langid = unsafe { GetUserDefaultUILanguage() };
    let primary = langid & 0x3FF;
    if primary == 0x04 {
        Some("zh-CN".to_string())
    } else {
        Some("en-US".to_string())
    }
}

#[cfg(target_os = "macos")]
fn detect_os_language() -> Option<String> {
    let output = std::process::Command::new("defaults")
        .args(["read", "-g", "AppleLanguages"])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout).to_lowercase();
    if text.contains("zh") {
        Some("zh-CN".to_string())
    } else {
        Some("en-US".to_string())
    }
}

#[cfg(target_os = "linux")]
fn detect_os_language() -> Option<String> {
    None
}

fn t<'a>(key: &'a str, lang: &str) -> &'a str {
    let is_zh = lang.starts_with("zh");
    match key {
        "toggle" => {
            if is_zh {
                "显示 / 隐藏"
            } else {
                "Show / Hide"
            }
        }
        "settings" => {
            if is_zh {
                "设置"
            } else {
                "Settings"
            }
        }
        "devtools" => {
            if is_zh {
                "开发者工具 (DevTools)"
            } else {
                "Developer Tools"
            }
        }
        "pause" => {
            if is_zh {
                "暂停记录"
            } else {
                "Pause Recording"
            }
        }
        "resume" => {
            if is_zh {
                "继续记录"
            } else {
                "Resume Recording"
            }
        }
        "lock" => {
            if is_zh {
                "立即锁定"
            } else {
                "Lock App"
            }
        }
        "quit" => {
            if is_zh {
                "退出"
            } else {
                "Quit"
            }
        }
        "tooltip" => {
            if is_zh {
                "Qollect"
            } else {
                "Qollect"
            }
        }
        "tooltip_paused" => {
            if is_zh {
                "Qollect (记录已暂停)"
            } else {
                "Qollect (Recording Paused)"
            }
        }
        _ => key,
    }
}

fn load_tray_icon(app: &AppHandle, is_paused: bool) -> Image<'static> {
    let icon_candidates: &[&str] = if is_paused {
        &[
            "icons/icon-disconnected-32.png",
            "icons/32x32.png",
            "icons/icon.png",
        ]
    } else {
        &["icons/32x32.png", "icons/icon.png"]
    };

    for icon_path in icon_candidates {
        if let Ok(icon) = Image::from_path(icon_path).or_else(|_| {
            let resource_dir = app.path().resource_dir().unwrap_or_default();
            Image::from_path(resource_dir.join(icon_path))
        }) {
            return icon;
        }
    }

    let fallback = if is_paused {
        include_bytes!("../icons/icon-disconnected-32.png").as_slice()
    } else {
        include_bytes!("../icons/32x32.png").as_slice()
    };
    Image::from_bytes(fallback).unwrap_or_else(|_| Image::new_owned(vec![0, 0, 0, 0], 1, 1))
}

/// Build a tray menu for the given language and pause state.
fn build_tray_menu(
    app: &AppHandle,
    lang: &str,
    is_paused: bool,
) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let show_hide = MenuItemBuilder::with_id("toggle", t("toggle", lang)).build(app)?;
    let settings = MenuItemBuilder::with_id("settings", t("settings", lang)).build(app)?;
    #[cfg(all(debug_assertions, feature = "devtools"))]
    let devtools = MenuItemBuilder::with_id("devtools", t("devtools", lang)).build(app)?;
    let pause_text = if is_paused {
        t("resume", lang)
    } else {
        t("pause", lang)
    };
    let pause = MenuItemBuilder::with_id("pause", pause_text).build(app)?;
    let lock = MenuItemBuilder::with_id("lock", t("lock", lang)).build(app)?;
    let quit = MenuItemBuilder::with_id("quit", t("quit", lang)).build(app)?;

    let builder = MenuBuilder::new(app)
        .item(&show_hide)
        .separator()
        .item(&settings);
    #[cfg(all(debug_assertions, feature = "devtools"))]
    let builder = builder.item(&devtools);

    builder
        .item(&pause)
        .item(&lock)
        .separator()
        .item(&quit)
        .build()
}

pub fn setup_tray(
    app: &AppHandle,
    config_language: Option<&str>,
) -> Result<(), Box<dyn std::error::Error>> {
    let lang = match config_language {
        Some(l) if !l.is_empty() => l.to_string(),
        _ => get_system_language(),
    };

    if let Some(lang_state) = app.try_state::<TrayLanguage>() {
        *lang_state.0.lock() = lang.clone();
    } else {
        app.manage(TrayLanguage(Mutex::new(lang.clone())));
    }

    let menu = build_tray_menu(app, &lang, false)?;
    let icon = load_tray_icon(app, false);

    if let Some(existing_tray) = app.tray_by_id("main") {
        let _ = existing_tray.set_menu(Some(menu));
        let _ = existing_tray.set_tooltip(Some(t("tooltip", &lang)));
        let _ = existing_tray.set_icon(Some(icon));
        return Ok(());
    }

    TrayIconBuilder::with_id("main")
        .icon(icon)
        .tooltip(t("tooltip", &lang))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| {
            let current_lang = app
                .try_state::<TrayLanguage>()
                .map(|s| s.0.lock().clone())
                .unwrap_or_else(|| "en-US".to_string());

            match event.id().as_ref() {
                "toggle" => {
                    toggle_main_window(app);
                }
                "settings" => {
                    let app_handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        match ensure_main_window(&app_handle) {
                            Ok(window) => {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                            Err(error) => {
                                eprintln!(
                                    "[Tray] failed to ensure main window for settings: {}",
                                    error
                                );
                            }
                        }
                        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                        let _ = app_handle.emit("open-settings", ());
                    });
                }
                #[cfg(all(debug_assertions, feature = "devtools"))]
                "devtools" => {
                    let app_handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Ok(window) = ensure_main_window(&app_handle) {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                            window.open_devtools();
                        }
                    });
                }
                "pause" => {
                    if let Some(manager) = app.try_state::<Arc<ClipboardManager>>() {
                        let is_paused = manager.is_paused();
                        if is_paused {
                            manager.resume();
                        } else {
                            manager.pause();
                        }
                        let new_paused = !is_paused;
                        // Rebuild menu with updated pause label
                        if let Some(tray) = app.tray_by_id("main") {
                            if let Ok(new_menu) = build_tray_menu(app, &current_lang, new_paused) {
                                let _ = tray.set_menu(Some(new_menu));
                            }
                            let tooltip = if new_paused {
                                t("tooltip_paused", &current_lang)
                            } else {
                                t("tooltip", &current_lang)
                            };
                            let _ = tray.set_tooltip(Some(tooltip));

                            let _ = tray.set_icon(Some(load_tray_icon(app, new_paused)));
                        }
                    }
                }
                "lock" => {
                    let app_handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let has_password = match app_handle.try_state::<crate::commands::ai_commands::AIState>() {
                            Some(ai_state) => ai_state
                                .config_repo
                                .load_general_config()
                                .await
                                .ok()
                                .flatten()
                                .map(|cfg| cfg.lock_password_hash.is_some())
                                .unwrap_or(false),
                            None => false,
                        };
                        if has_password {
                            if let Some(lock_state) =
                                app_handle.try_state::<Arc<crate::core::app_lock::AppLockState>>()
                            {
                                lock_state.lock();
                            }
                            let _ = app_handle.emit("app-locked", ());
                        }
                    });
                }
                "quit" => {
                    if let Some(exit_state) = app.try_state::<AppExitState>() {
                        exit_state.mark_user_requested_exit();
                    }
                    app.exit(0);
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let tauri::tray::TrayIconEvent::Click {
                button: tauri::tray::MouseButton::Left,
                button_state: tauri::tray::MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}

/// Update tray menu text when the user changes language in settings.
pub fn update_tray_language(app: &AppHandle, lang: &str) {
    // Update shared language state
    if let Some(lang_state) = app.try_state::<TrayLanguage>() {
        *lang_state.0.lock() = lang.to_string();
    }

    let is_paused = app
        .try_state::<Arc<ClipboardManager>>()
        .map(|m| m.is_paused())
        .unwrap_or(false);

    // Rebuild and replace the entire menu
    let Some(tray) = app.tray_by_id("main") else {
        return;
    };
    if let Ok(new_menu) = build_tray_menu(app, lang, is_paused) {
        let _ = tray.set_menu(Some(new_menu));
    }
    let tooltip = if is_paused {
        t("tooltip_paused", lang)
    } else {
        t("tooltip", lang)
    };
    let _ = tray.set_tooltip(Some(tooltip));
}

fn toggle_main_window(app: &tauri::AppHandle) {
    crate::window_lifecycle::record_external_active_window();
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Some(window) = app_handle.get_webview_window(MAIN_WINDOW_LABEL) {
            let is_visible = window.is_visible().unwrap_or(false);
            let is_minimized = window.is_minimized().unwrap_or(false);

            if is_visible && !is_minimized {
                hide_main_window(&app_handle);
                return;
            }
        }

        crate::window_lifecycle::record_external_active_window();
        match ensure_main_window(&app_handle) {
            Ok(window) => {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            Err(error) => {
                eprintln!("[Tray] failed to ensure main window on toggle: {}", error);
            }
        }
    });
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ShutdownPhase {
    Idle,
    InProgress,
    Complete,
}

static SHUTDOWN_BARRIER: std::sync::LazyLock<(parking_lot::Mutex<ShutdownPhase>, parking_lot::Condvar)> =
    std::sync::LazyLock::new(|| (parking_lot::Mutex::new(ShutdownPhase::Idle), parking_lot::Condvar::new()));

pub async fn perform_shutdown_async(app: &tauri::AppHandle) {
    let should_run = {
        let (lock, _) = &*SHUTDOWN_BARRIER;
        let mut phase = lock.lock();
        if *phase == ShutdownPhase::Idle {
            *phase = ShutdownPhase::InProgress;
            true
        } else {
            false
        }
    };
    if !should_run {
        // Wait off the async worker until the in-flight shutdown finishes WAL checkpoint + DB obfuscation.
        let _ = tokio::task::spawn_blocking(|| {
            let (lock, cvar) = &*SHUTDOWN_BARRIER;
            let mut phase = lock.lock();
            while *phase != ShutdownPhase::Complete {
                cvar.wait(&mut phase);
            }
        })
        .await;
        return;
    }

    struct ShutdownCompleteGuard;
    impl Drop for ShutdownCompleteGuard {
        fn drop(&mut self) {
            let (lock, cvar) = &*SHUTDOWN_BARRIER;
            let mut phase = lock.lock();
            *phase = ShutdownPhase::Complete;
            cvar.notify_all();
        }
    }
    let _complete_guard = ShutdownCompleteGuard;

    crate::crash_log::record_lifecycle_event("SHUTDOWN_START", "perform_shutdown entered");
    crate::copy_on_select::stop_copy_on_select_monitor();
    crate::window_lifecycle::stop_external_window_tracker();
    #[cfg(target_os = "windows")]
    crate::platform::windows::windows::stop_windows_clipboard_listener();
    #[cfg(target_os = "macos")]
    crate::platform::macos::stop_macos_clipboard_listener();
    #[cfg(target_os = "linux")]
    crate::platform::linux::stop_linux_clipboard_listener();

    println!("[Shutdown] Cleaning up tray icon");
    // Dispatch tray removal asynchronously onto the main thread so calling `perform_shutdown_async`
    // from a Tokio worker while the main thread waits on SHUTDOWN_BARRIER can never ABBA deadlock.
    let app_for_tray = app.clone();
    let _ = app.run_on_main_thread(move || {
        if app_for_tray.tray_by_id("main").is_some() {
            let _ = app_for_tray.remove_tray_by_id("main");
        }
    });

    if let Some(mcp_state) = app.try_state::<crate::commands::mcp_commands::McpState>() {
        let _lifecycle = mcp_state.lifecycle_lock.lock().await;
        let server = {
            let mut guard = mcp_state.server.lock().await;
            guard.take()
        };
        if let Some(server) = server {
            server.shutdown().await;
        }
    }

    // Flush WAL and close all SQLite pool connections BEFORE obfuscating the DB header
    // so we never corrupt or race with open SQLite file handles during shutdown.
    if let Some(manager) = app.try_state::<Arc<ClipboardManager>>() {
        let manager_clone = Arc::clone(&manager);
        manager_clone.prepare_shutdown().await;
    }

    if let Ok(app_dir) = app.path().app_data_dir() {
        let db_path = app_dir.join("qollect.db");
        match tokio::task::spawn_blocking(move || crate::core::db_obfuscate::obfuscate_db(&db_path))
            .await
        {
            Ok(Ok(())) => {}
            Ok(Err(err)) => {
                eprintln!("[Shutdown] DB obfuscation skipped: {}", err);
                crate::crash_log::record_lifecycle_event("SHUTDOWN_DB_WARN", &err);
            }
            Err(join_err) => {
                let msg = format!("DB obfuscation task join error: {}", join_err);
                eprintln!("[Shutdown] {}", msg);
                crate::crash_log::record_lifecycle_event("SHUTDOWN_DB_WARN", &msg);
            }
        }
    } else {
        eprintln!("[Shutdown] Failed to resolve app data dir during shutdown");
    }

    crate::crash_log::record_lifecycle_event("SHUTDOWN_COMPLETE", "perform_shutdown finished cleanly");
}

pub fn perform_shutdown(app: &tauri::AppHandle) {
    // Called synchronously on the main thread during RunEvent::Exit; remove the tray icon
    // immediately before waiting on SHUTDOWN_BARRIER or block_on so Windows never leaves a ghost icon.
    if app.tray_by_id("main").is_some() {
        let _ = app.remove_tray_by_id("main");
    }

    let already_started = {
        let (lock, _) = &*SHUTDOWN_BARRIER;
        *lock.lock() != ShutdownPhase::Idle
    };
    if already_started {
        // Wait with a bounded deadline so the main UI thread can never hang indefinitely on exit.
        let (lock, cvar) = &*SHUTDOWN_BARRIER;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut phase = lock.lock();
        while *phase != ShutdownPhase::Complete {
            let now = std::time::Instant::now();
            if now >= deadline {
                eprintln!("[Shutdown] Timed out waiting for in-flight shutdown after 5s");
                break;
            }
            let wait_res = cvar.wait_for(&mut phase, deadline.saturating_duration_since(now));
            if wait_res.timed_out() && *phase != ShutdownPhase::Complete {
                eprintln!("[Shutdown] Timed out waiting for in-flight shutdown");
                break;
            }
        }
        return;
    }
    tauri::async_runtime::block_on(perform_shutdown_async(app));
}
