use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewWindow, WebviewWindowBuilder};

pub const MAIN_WINDOW_LABEL: &str = "main";
const MAIN_WINDOW_IDLE_SLEEP_DELAY: Duration = Duration::from_secs(15);

static WEBVIEW_SLEEP_GENERATION: AtomicU64 = AtomicU64::new(0);
static WEBVIEW_LOW_MEMORY_ACTIVE: AtomicBool = AtomicBool::new(false);

#[inline]
fn bump_sleep_generation() -> u64 {
    WEBVIEW_SLEEP_GENERATION.fetch_add(1, Ordering::SeqCst) + 1
}

#[inline]
fn is_sleep_generation_current(expected: u64) -> bool {
    WEBVIEW_SLEEP_GENERATION.load(Ordering::SeqCst) == expected
}

#[derive(Default)]
pub struct AppExitState {
    user_requested_exit: AtomicBool,
}

impl AppExitState {
    pub fn mark_user_requested_exit(&self) {
        self.user_requested_exit.store(true, Ordering::SeqCst);
    }

    pub fn is_user_requested_exit(&self) -> bool {
        self.user_requested_exit.load(Ordering::SeqCst)
    }
}

fn find_main_window_config(app: &AppHandle) -> Option<tauri::utils::config::WindowConfig> {
    app.config()
        .app
        .windows
        .iter()
        .find(|cfg| cfg.label == MAIN_WINDOW_LABEL)
        .cloned()
}

pub fn ensure_main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        return Ok(window);
    }

    let config = find_main_window_config(app)
        .ok_or_else(|| format!("main window config '{}' not found", MAIN_WINDOW_LABEL))?;

    WebviewWindowBuilder::from_config(app, &config)
        .map_err(|e| format!("failed to create main window builder: {}", e))?
        .build()
        .map_err(|e| format!("failed to build main window: {}", e))
}

#[cfg(target_os = "windows")]
fn restore_webview2_active_state(
    controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, ICoreWebView2_3, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows_core::Interface;

    unsafe {
        let _ = controller.SetIsVisible(true);
        if let Ok(core_webview) = controller.CoreWebView2() {
            if let Ok(wv3) = core_webview.cast::<ICoreWebView2_3>() {
                let _ = wv3.Resume();
            }
            if let Ok(wv19) = core_webview.cast::<ICoreWebView2_19>() {
                let _ = wv19.SetMemoryUsageTargetLevel(
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
                );
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn trim_current_process_working_set() {
    use windows::Win32::System::ProcessStatus::K32EmptyWorkingSet;
    use windows::Win32::System::Threading::GetCurrentProcess;

    unsafe {
        let _ = K32EmptyWorkingSet(GetCurrentProcess());
    }
}

/// Cancel any pending background L1 idle-sleep timer and, if WebView2 was put into
/// low-memory/suspended state, immediately restore it before the window becomes visible.
pub fn wake_main_window_webview(window: &WebviewWindow) {
    bump_sleep_generation();
    let was_sleeping = WEBVIEW_LOW_MEMORY_ACTIVE.swap(false, Ordering::SeqCst);

    #[cfg(target_os = "windows")]
    {
        if was_sleeping {
            let _ = window.with_webview(|wv| {
                let controller = wv.controller();
                restore_webview2_active_state(&controller);
            });
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, was_sleeping);
    }
}

/// Wake WebView2 (if suspended), unminimize if needed, show, and focus the main window.
pub fn show_main_window(window: &WebviewWindow) {
    wake_main_window_webview(window);
    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    let _ = window.show();
    let _ = window.set_focus();
}

/// Schedule an L1 warm-sleep transition for the hidden main window after a short debounce so
/// rapid hide/show clipboard workflows remain instant while prolonged background idle releases RAM.
pub fn schedule_main_window_idle_sleep(app: &AppHandle) {
    let target_gen = bump_sleep_generation();
    let app_handle = app.clone();

    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(MAIN_WINDOW_IDLE_SLEEP_DELAY).await;
        if !is_sleep_generation_current(target_gen) {
            return;
        }

        let Some(window) = app_handle.get_webview_window(MAIN_WINDOW_LABEL) else {
            return;
        };

        // Never suspend a visible or always-on-top window.
        if window.is_visible().unwrap_or(true) || window.is_always_on_top().unwrap_or(false) {
            return;
        }

        #[cfg(target_os = "windows")]
        {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, ICoreWebView2_3, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
            };
            use webview2_com::TrySuspendCompletedHandler;
            use windows_core::Interface;

            let _ = window.with_webview(move |wv| {
                if !is_sleep_generation_current(target_gen) {
                    return;
                }
                let controller = wv.controller();
                let Ok(core_webview) = (unsafe { controller.CoreWebView2() }) else {
                    return;
                };

                WEBVIEW_LOW_MEMORY_ACTIVE.store(true, Ordering::SeqCst);

                if let Ok(wv19) = core_webview.cast::<ICoreWebView2_19>() {
                    unsafe {
                        let _ = wv19.SetMemoryUsageTargetLevel(
                            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                        );
                    }
                }

                // WebView2 requires IsVisible == FALSE before TrySuspend can succeed,
                // and setting it false also drops off-screen compositor surfaces.
                unsafe {
                    let _ = controller.SetIsVisible(false);
                }

                if let Ok(wv3) = core_webview.cast::<ICoreWebView2_3>() {
                    let controller_for_cb = controller.clone();
                    let handler = TrySuspendCompletedHandler::create(Box::new(
                        move |hr, is_successful| {
                            // Race guard: if the user woke the window while TrySuspend was
                            // in-flight, immediately restore active state so it never sticks.
                            if !is_sleep_generation_current(target_gen) {
                                WEBVIEW_LOW_MEMORY_ACTIVE.store(false, Ordering::SeqCst);
                                restore_webview2_active_state(&controller_for_cb);
                            } else if hr.is_err() || !is_successful {
                                eprintln!(
                                    "[WindowLifecycle] WebView2 TrySuspend skipped (hr={:?}, ok={})",
                                    hr, is_successful
                                );
                            }
                            Ok(())
                        },
                    ));
                    unsafe {
                        let _ = wv3.TrySuspend(&handler);
                    }
                }
            });
        }

        if let Some(manager) =
            app_handle.try_state::<Arc<crate::core::clipboard_manager::ClipboardManager>>()
        {
            manager.shrink_database_memory().await;
        }

        #[cfg(target_os = "windows")]
        if is_sleep_generation_current(target_gen) {
            trim_current_process_working_set();
        }
    });
}

pub fn hide_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = window.hide();
        schedule_main_window_idle_sleep(app);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TrackedExternalWindow {
    pub hwnd: usize,
    pub focus_hwnd: usize,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const MAX_EXTERNAL_WINDOW_MRU: usize = 8;

static LAST_EXTERNAL_ACTIVE_HWND: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
static EXTERNAL_WINDOW_MRU: LazyLock<Mutex<Vec<TrackedExternalWindow>>> =
    LazyLock::new(|| Mutex::new(Vec::with_capacity(MAX_EXTERNAL_WINDOW_MRU)));
static TRACKER_THREAD_ID: std::sync::atomic::AtomicU32 =
    std::sync::atomic::AtomicU32::new(0);

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn push_mru_entry(mru: &mut Vec<TrackedExternalWindow>, entry: TrackedExternalWindow) {
    if entry.hwnd == 0 {
        return;
    }
    if let Some(pos) = mru.iter().position(|item| item.hwnd == entry.hwnd) {
        let prev = mru.remove(pos);
        // Preserve a previously captured child focus handle if the new snapshot didn't report one.
        let merged = TrackedExternalWindow {
            hwnd: entry.hwnd,
            focus_hwnd: if entry.focus_hwnd != 0 {
                entry.focus_hwnd
            } else {
                prev.focus_hwnd
            },
        };
        mru.insert(0, merged);
    } else {
        mru.insert(0, entry);
        if mru.len() > MAX_EXTERNAL_WINDOW_MRU {
            mru.truncate(MAX_EXTERNAL_WINDOW_MRU);
        }
    }
}

pub fn stop_external_window_tracker() {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_QUIT};

        let tid = TRACKER_THREAD_ID.swap(0, Ordering::SeqCst);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
    }
}

/// Returns true for Windows desktop/taskbar/XAML-shell/Alt+Tab/popup/IME classes that
/// must never be recorded as an auto-paste destination.
pub fn is_ignored_shell_class(name: &str) -> bool {
    matches!(
        name,
        "Progman"
            | "WorkerW"
            | "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "NotifyIconOverflowWindow"
            | "TopLevelWindowForOverflowXamlIsland"
            | "TaskListThumbnailWnd"
            | "Windows.UI.Core.CoreWindow"
            | "XamlExplorerHostIslandWindow"
            | "Xaml_WindowedPopupClass"
            | "MultitaskingViewFrame"
            | "TaskSwitcherWnd"
            | "TaskSwitcherOverlayWnd"
            | "ForegroundStaging"
            | "#32768"
            | "IME"
            | "MSCTFIME UI"
            | "Default IME"
            | "tooltips_class32"
    )
}

#[cfg(target_os = "windows")]
fn is_window_cloaked(hwnd: windows::Win32::Foundation::HWND) -> bool {
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};

    let mut cloaked: u32 = 0;
    let res = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast(),
            std::mem::size_of::<u32>() as u32,
        )
    };
    res.is_ok() && cloaked != 0
}

#[cfg(target_os = "windows")]
pub fn normalize_root_hwnd(
    hwnd: windows::Win32::Foundation::HWND,
) -> windows::Win32::Foundation::HWND {
    use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, GA_ROOT};

    if hwnd.is_invalid() {
        return hwnd;
    }
    let root = unsafe { GetAncestor(hwnd, GA_ROOT) };
    if root.is_invalid() {
        hwnd
    } else {
        root
    }
}

#[cfg(target_os = "windows")]
pub fn is_valid_external_target(hwnd: windows::Win32::Foundation::HWND) -> bool {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::Input::KeyboardAndMouse::IsWindowEnabled;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, IsIconic,
        IsWindow, IsWindowVisible, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW,
    };

    unsafe {
        if hwnd.is_invalid() || !IsWindow(hwnd).as_bool() || !IsWindowVisible(hwnd).as_bool() {
            return false;
        }
        if !IsWindowEnabled(hwnd).as_bool() {
            return false;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 || pid == std::process::id() {
            return false;
        }

        // Skip Windows 10/11 suspended UWP apps and windows on inactive virtual desktops.
        if is_window_cloaked(hwnd) {
            return false;
        }

        // Skip non-activatable HUD overlays and floating tool windows (unless promoted as app windows).
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if (ex_style & WS_EX_NOACTIVATE.0) != 0 {
            return false;
        }
        if (ex_style & WS_EX_TOOLWINDOW.0) != 0 && (ex_style & WS_EX_APPWINDOW.0) == 0 {
            return false;
        }

        // Reject zero-area hidden helper windows while still allowing minimized taskbar windows.
        if !IsIconic(hwnd).as_bool() {
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_ok()
                && (rect.right <= rect.left || rect.bottom <= rect.top)
            {
                return false;
            }
        }

        let mut class_name = [0u16; 64];
        let len = GetClassNameW(hwnd, &mut class_name);
        if len > 0 {
            let name = String::from_utf16_lossy(&class_name[..len as usize]);
            if is_ignored_shell_class(&name) {
                return false;
            }
        }
        true
    }
}

#[cfg(target_os = "windows")]
fn capture_child_focus_hwnd(root_hwnd: windows::Win32::Foundation::HWND) -> usize {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetGUIThreadInfo, GetWindowThreadProcessId, IsChild, IsWindow, GUITHREADINFO,
    };

    unsafe {
        let tid = GetWindowThreadProcessId(root_hwnd, None);
        if tid == 0 {
            return 0;
        }
        let mut gui = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        if GetGUIThreadInfo(tid, &mut gui).is_ok()
            && !gui.hwndFocus.is_invalid()
            && gui.hwndFocus != root_hwnd
            && IsWindow(gui.hwndFocus).as_bool()
            && IsChild(root_hwnd, gui.hwndFocus).as_bool()
        {
            return gui.hwndFocus.0 as usize;
        }
        0
    }
}

#[cfg(target_os = "windows")]
fn record_external_hwnd_if_valid(hwnd: windows::Win32::Foundation::HWND) {
    let root_hwnd = normalize_root_hwnd(hwnd);
    if is_valid_external_target(root_hwnd) {
        let hwnd_val = root_hwnd.0 as usize;
        let focus_hwnd = capture_child_focus_hwnd(root_hwnd);
        LAST_EXTERNAL_ACTIVE_HWND.store(hwnd_val, Ordering::SeqCst);
        let mut mru = EXTERNAL_WINDOW_MRU.lock();
        push_mru_entry(
            &mut mru,
            TrackedExternalWindow {
                hwnd: hwnd_val,
                focus_hwnd,
            },
        );
    }
}

pub fn record_external_active_window() {
    #[cfg(target_os = "windows")]
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        let hwnd = GetForegroundWindow();
        record_external_hwnd_if_valid(hwnd);
    }
}

pub fn get_last_external_active_window() -> usize {
    LAST_EXTERNAL_ACTIVE_HWND.load(Ordering::SeqCst)
}

/// Resolves the best currently-valid external paste destination `(root_hwnd, child_focus_hwnd)`.
/// Walks the MRU history from newest to oldest, re-validating visibility/cloaking/style on each
/// entry so closed, hidden, or Win11 transient shell popups are skipped automatically before
/// falling back to Z-order scanning.
pub fn resolve_external_paste_target(self_fg_hwnd_val: usize) -> Option<TrackedExternalWindow> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{IsChild, IsWindow};

        let candidates: Vec<TrackedExternalWindow> = {
            let mru = EXTERNAL_WINDOW_MRU.lock();
            mru.clone()
        };

        for entry in candidates {
            let root = HWND(entry.hwnd as *mut _);
            if is_valid_external_target(root) {
                let valid_focus = if entry.focus_hwnd != 0 {
                    let focus = HWND(entry.focus_hwnd as *mut _);
                    unsafe {
                        if IsWindow(focus).as_bool() && IsChild(root, focus).as_bool() {
                            entry.focus_hwnd
                        } else {
                            0
                        }
                    }
                } else {
                    0
                };
                return Some(TrackedExternalWindow {
                    hwnd: entry.hwnd,
                    focus_hwnd: valid_focus,
                });
            }
        }

        let fallback = find_fallback_external_window(self_fg_hwnd_val);
        if fallback != 0 {
            return Some(TrackedExternalWindow {
                hwnd: fallback,
                focus_hwnd: 0,
            });
        }
        None
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = self_fg_hwnd_val;
        None
    }
}

/// Finds a fallback visible external top-level window below `start_hwnd` in Windows Z-order.
/// Used when no prior foreground event was captured or previously recorded windows are no longer valid.
pub fn find_fallback_external_window(start_hwnd_val: usize) -> usize {
    #[cfg(target_os = "windows")]
    unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, GetWindow, GW_HWNDNEXT,
        };

        let start = if start_hwnd_val != 0 {
            HWND(start_hwnd_val as *mut _)
        } else {
            GetForegroundWindow()
        };
        if start.is_invalid() {
            return 0;
        }

        let mut curr = start;
        for _ in 0..96 {
            match GetWindow(curr, GW_HWNDNEXT) {
                Ok(next) => {
                    if is_valid_external_target(next) {
                        return next.0 as usize;
                    }
                    curr = next;
                }
                Err(_) => break,
            }
        }
        0
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = start_hwnd_val;
        0
    }
}

/// Continuously tracks the most recently focused external window via Windows
/// `EVENT_SYSTEM_FOREGROUND` so auto-paste works reliably regardless
/// of how Qollect was opened (shortcut, tray, taskbar, side-by-side, or always-on-top).
pub fn start_external_window_tracker() {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::{HMODULE, HWND};
        use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
        use windows::Win32::UI::WindowsAndMessaging::{
            DispatchMessageW, GetMessageW, TranslateMessage, EVENT_SYSTEM_FOREGROUND, MSG,
            WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS,
        };

        unsafe extern "system" fn foreground_event_proc(
            _hook: HWINEVENTHOOK,
            _event: u32,
            hwnd: HWND,
            _id_object: i32,
            _id_child: i32,
            _id_event_thread: u32,
            _dwms_event_time: u32,
        ) {
            record_external_hwnd_if_valid(hwnd);
        }

        record_external_active_window();

        std::thread::spawn(|| unsafe {
            use windows::Win32::System::Threading::GetCurrentThreadId;
            let tid = GetCurrentThreadId();
            TRACKER_THREAD_ID.store(tid, Ordering::SeqCst);

            let hook = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                HMODULE::default(),
                Some(foreground_event_proc),
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            );
            if hook.is_invalid() {
                let _ = TRACKER_THREAD_ID.compare_exchange(
                    tid,
                    0,
                    Ordering::SeqCst,
                    Ordering::SeqCst,
                );
                eprintln!("[WindowLifecycle] Failed to install foreground window tracker");
                return;
            }

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, HWND::default(), 0, 0).0 > 0 {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            let _ = UnhookWinEvent(hook);
            let _ = TRACKER_THREAD_ID.compare_exchange(
                tid,
                0,
                Ordering::SeqCst,
                Ordering::SeqCst,
            );
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignored_shell_classes_cover_win11_modern_overlays_and_alt_tab() {
        for cls in [
            "Progman",
            "WorkerW",
            "Shell_TrayWnd",
            "Windows.UI.Core.CoreWindow",
            "XamlExplorerHostIslandWindow",
            "Xaml_WindowedPopupClass",
            "MultitaskingViewFrame",
            "TaskSwitcherWnd",
            "ForegroundStaging",
            "#32768",
            "MSCTFIME UI",
        ] {
            assert!(is_ignored_shell_class(cls), "expected {} to be ignored", cls);
        }
        for app_cls in ["Chrome_WidgetWin_1", "CASCADIA_HOSTING_WINDOW_CLASS", "Notepad", "WeChatMainWndForPC"] {
            assert!(!is_ignored_shell_class(app_cls), "expected {} NOT to be ignored", app_cls);
        }
    }

    #[test]
    fn mru_stack_dedupes_preserves_child_focus_and_bounds_capacity() {
        let mut mru = Vec::new();
        for i in 1..=10usize {
            push_mru_entry(&mut mru, TrackedExternalWindow { hwnd: i, focus_hwnd: i * 10 });
        }
        assert_eq!(mru.len(), MAX_EXTERNAL_WINDOW_MRU);
        assert_eq!(mru[0], TrackedExternalWindow { hwnd: 10, focus_hwnd: 100 });
        assert_eq!(mru[7], TrackedExternalWindow { hwnd: 3, focus_hwnd: 30 });

        // Re-focusing hwnd 5 with focus_hwnd=0 should promote it and retain focus_hwnd=50.
        push_mru_entry(&mut mru, TrackedExternalWindow { hwnd: 5, focus_hwnd: 0 });
        assert_eq!(mru[0], TrackedExternalWindow { hwnd: 5, focus_hwnd: 50 });
        assert_eq!(mru.len(), MAX_EXTERNAL_WINDOW_MRU);
    }

    #[test]
    fn sleep_generation_token_invalidates_stale_timers_on_wake() {
        let gen1 = bump_sleep_generation();
        assert!(is_sleep_generation_current(gen1));

        let gen2 = bump_sleep_generation();
        assert!(gen2 > gen1);
        assert!(!is_sleep_generation_current(gen1));
        assert!(is_sleep_generation_current(gen2));
    }
}
