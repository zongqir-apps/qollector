use crate::core::clipboard_manager::ClipboardManager;
use crate::core::models::{ClipboardItem, SearchFilters};
#[cfg(target_os = "windows")]
use crate::window_lifecycle::{hide_main_window, MAIN_WINDOW_LABEL};
use serde::Serialize;
use std::io::Read;
use std::path::Path;
use std::sync::Arc;
#[cfg(target_os = "windows")]
use tauri::Manager;
use tauri::State;

const MAX_RECENT_ITEMS_LIMIT: i32 = 5_000;
const MAX_SEARCH_ITEMS_LIMIT: i32 = 5_000;
const MAX_SEARCH_ITEM_IDS_LIMIT: i32 = 10_000;
const MAX_USER_TAGS_LIMIT: i32 = 1_000;

fn clamp_i32_limit(value: i32, max_limit: i32) -> i32 {
    value.clamp(1, max_limit)
}

fn clamp_usize_limit(value: Option<i32>, default_limit: i32, max_limit: i32) -> usize {
    value.unwrap_or(default_limit).clamp(1, max_limit) as usize
}

#[tauri::command]
pub async fn get_recent_items(
    manager: State<'_, Arc<ClipboardManager>>,
    limit: i32,
) -> Result<Vec<ClipboardItem>, String> {
    manager
        .get_recent(clamp_i32_limit(limit, MAX_RECENT_ITEMS_LIMIT))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_recent_items_light(
    manager: State<'_, Arc<ClipboardManager>>,
    limit: i32,
) -> Result<Vec<ClipboardItem>, String> {
    manager
        .get_recent_light(clamp_i32_limit(limit, MAX_RECENT_ITEMS_LIMIT))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_more_items(
    manager: State<'_, Arc<ClipboardManager>>,
    limit: i32,
    offset: i32,
) -> Result<Vec<ClipboardItem>, String> {
    manager
        .get_recent_paged(clamp_i32_limit(limit, MAX_RECENT_ITEMS_LIMIT), offset.max(0))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_collection_favorite_items(
    manager: State<'_, Arc<ClipboardManager>>,
) -> Result<Vec<ClipboardItem>, String> {
    manager
        .get_collection_favorite_items()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn reorder_collection_favorite_items(
    manager: State<'_, Arc<ClipboardManager>>,
    ordered_ids: Vec<String>,
) -> Result<(), String> {
    manager
        .reorder_collection_favorite_items(&ordered_ids)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_item_by_id(
    manager: State<'_, Arc<ClipboardManager>>,
    id: String,
) -> Result<Option<ClipboardItem>, String> {
    manager.get_item_by_id(&id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn copy_item(
    manager: State<'_, Arc<ClipboardManager>>,
    item: ClipboardItem,
    skip_touch: Option<bool>,
) -> Result<(), String> {
    manager
        .copy_to_clipboard_ext(&item, skip_touch.unwrap_or(false))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn copy_plain_text(
    manager: State<'_, Arc<ClipboardManager>>,
    text: String,
) -> Result<(), String> {
    manager
        .copy_plain_text(&text)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn update_item(
    manager: State<'_, Arc<ClipboardManager>>,
    item: ClipboardItem,
) -> Result<(), String> {
    manager.update_item(&item).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn update_item_code_language(
    manager: State<'_, Arc<ClipboardManager>>,
    id: String,
    code_language: String,
) -> Result<(), String> {
    let trimmed = code_language.trim();
    if id.trim().is_empty() || trimmed.is_empty() {
        return Ok(());
    }
    manager
        .update_item_code_language(&id, trimmed)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_item(
    manager: State<'_, Arc<ClipboardManager>>,
    id: String,
) -> Result<(), String> {
    manager.delete_item(&id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn toggle_favorite_item(
    manager: State<'_, Arc<ClipboardManager>>,
    id: String,
) -> Result<bool, String> {
    manager
        .toggle_favorite(&id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn search_items(
    manager: State<'_, Arc<ClipboardManager>>,
    query: String,
    limit: Option<i32>,
    filters: Option<SearchFilters>,
) -> Result<Vec<ClipboardItem>, String> {
    manager
        .search_items_with_filters_ui(
            &query,
            filters.unwrap_or_default(),
            clamp_usize_limit(limit, 200, MAX_SEARCH_ITEMS_LIMIT),
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn search_item_ids(
    manager: State<'_, Arc<ClipboardManager>>,
    query: String,
    limit: Option<i32>,
    filters: Option<SearchFilters>,
) -> Result<Vec<String>, String> {
    manager
        .search_item_ids_ui(
            &query,
            filters.unwrap_or_default(),
            clamp_usize_limit(limit, 1000, MAX_SEARCH_ITEM_IDS_LIMIT),
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_user_tags(
    manager: State<'_, Arc<ClipboardManager>>,
    query: Option<String>,
    limit: Option<i32>,
    only_favorite: Option<bool>,
    only_pinned: Option<bool>,
) -> Result<Vec<String>, String> {
    manager
        .get_user_tags(
            query.as_deref(),
            clamp_i32_limit(limit.unwrap_or(80), MAX_USER_TAGS_LIMIT),
            only_favorite.unwrap_or(false),
            only_pinned.unwrap_or(false),
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_item(
    manager: State<'_, Arc<ClipboardManager>>,
    id: String,
) -> Result<(), String> {
    let item = manager
        .get_item_by_id(&id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Item not found".to_string())?;

    match item.type_.as_str() {
        "link" => {
            let raw = item
                .content
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "Link content is empty".to_string())?;
            let normalized = if raw.contains("://") {
                raw.to_string()
            } else {
                format!("https://{}", raw)
            };
            tokio::task::spawn_blocking(move || crate::core::safe_open::open_http_url(&normalized))
                .await
                .map_err(|e| format!("Open link task failed: {}", e))??;
        }
        "file" => {
            let target = first_file_target(
                item.content
                    .as_deref()
                    .ok_or_else(|| "File path is empty".to_string())?,
            )?;
            tokio::task::spawn_blocking(move || {
                crate::core::safe_open::open_local_file_safely(&target)
            })
            .await
            .map_err(|e| format!("Open file task failed: {}", e))??;
        }
        _ => return Err("Only link and file types can be opened".to_string()),
    };

    Ok(())
}

#[tauri::command]
pub async fn open_url(url: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || crate::core::safe_open::open_http_url(&url))
        .await
        .map_err(|e| format!("Open URL task failed: {}", e))?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoPasteResult {
    pub pasted: bool,
    pub reason: String,
    pub target_exe: Option<String>,
    pub target_class: Option<String>,
    pub actual_fg_exe: Option<String>,
    pub actual_fg_class: Option<String>,
    pub focus_ready: bool,
    pub is_elevated: bool,
    pub settle_ms: u64,
    pub shortcut_used: Option<String>,
}

impl AutoPasteResult {
    fn failed(reason: impl Into<String>) -> Self {
        Self {
            pasted: false,
            reason: reason.into(),
            target_exe: None,
            target_class: None,
            actual_fg_exe: None,
            actual_fg_class: None,
            focus_ready: false,
            is_elevated: false,
            settle_ms: 0,
            shortcut_used: None,
        }
    }
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PasteShortcut {
    CtrlV,
    CtrlShiftV,
    ShiftInsert,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
impl PasteShortcut {
    fn as_str(self) -> &'static str {
        match self {
            Self::CtrlV => "ctrl+v",
            Self::CtrlShiftV => "ctrl+shift+v",
            Self::ShiftInsert => "shift+insert",
        }
    }
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn compute_paste_strategy(exe_name: Option<&str>) -> (u64, PasteShortcut) {
    let lower = exe_name
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();

    const RDP_VDI_EXES: &[&str] = &[
        "mstsc.exe",
        "vmware-view.exe",
        "omnissa-view.exe",
        "vmware.exe",
        "vmware-vmx.exe",
        "virtualboxvm.exe",
        "vmconnect.exe",
        "wfica32.exe",
        "cdviewer.exe",
        "hdpclient.exe",
        "cloudclient.exe",
        "workspaceclient.exe",
        "adesk.exe",
        "sangforclient.exe",
        "sangforvdi.exe",
        "wuying.exe",
        "aliyun_wuying.exe",
        "edsclient.exe",
        "ctyundesk.exe",
        "ctyunclient.exe",
        "qaxvdi.exe",
        "teamviewer.exe",
        "anydesk.exe",
        "vncviewer.exe",
        "rustdesk.exe",
        "todesk.exe",
        "sunloginclient.exe",
        "sunlogin.exe",
        "orayclient.exe",
        "parsec.exe",
        "moonlight.exe",
    ];
    if RDP_VDI_EXES.contains(&lower.as_str()) {
        return (220, PasteShortcut::CtrlV);
    }

    const SHIFT_INSERT_TERMINALS: &[&str] = &[
        "putty.exe",
        "superputty.exe",
        "mintty.exe",
        "xshell.exe",
        "mobaxterm.exe",
        "securecrt.exe",
    ];
    if SHIFT_INSERT_TERMINALS.contains(&lower.as_str()) {
        return (75, PasteShortcut::ShiftInsert);
    }

    const CTRL_SHIFT_V_TERMINALS: &[&str] = &[
        "windowsterminal.exe",
        "alacritty.exe",
        "wezterm-gui.exe",
        "kitty.exe",
        "tabby.exe",
        "hyper.exe",
        "warp.exe",
        "rio.exe",
        "ghostty.exe",
        "electerm.exe",
        "windterm.exe",
        "finalshell.exe",
    ];
    if CTRL_SHIFT_V_TERMINALS.contains(&lower.as_str()) {
        return (80, PasteShortcut::CtrlShiftV);
    }

    const HEAVY_RENDERER_EXES: &[&str] = &[
        "chrome.exe",
        "msedge.exe",
        "brave.exe",
        "vivaldi.exe",
        "opera.exe",
        "arc.exe",
        "firefox.exe",
        "code.exe",
        "cursor.exe",
        "windsurf.exe",
        "feishu.exe",
        "lark.exe",
        "dingtalk.exe",
        "wxwork.exe",
        "wechat.exe",
        "weixin.exe",
        "slack.exe",
        "discord.exe",
        "notion.exe",
        "obsidian.exe",
        "teams.exe",
        "ms-teams.exe",
        "electron.exe",
        "winword.exe",
        "excel.exe",
        "powerpnt.exe",
        "wps.exe",
        "et.exe",
        "wpp.exe",
    ];
    if HEAVY_RENDERER_EXES.contains(&lower.as_str()) {
        return (95, PasteShortcut::CtrlV);
    }

    (65, PasteShortcut::CtrlV)
}

#[cfg(target_os = "windows")]
struct WinHandleGuard(windows::Win32::Foundation::HANDLE);

#[cfg(target_os = "windows")]
impl Drop for WinHandleGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = windows::Win32::Foundation::CloseHandle(self.0);
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn get_window_class_name(hwnd: windows::Win32::Foundation::HWND) -> Option<String> {
    use windows::Win32::UI::WindowsAndMessaging::GetClassNameW;

    if hwnd.is_invalid() {
        return None;
    }
    let mut buf = [0u16; 128];
    let len = unsafe { GetClassNameW(hwnd, &mut buf) };
    if len > 0 {
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
fn get_process_exe_name(pid: u32) -> Option<String> {
    use windows::core::PWSTR;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };

    if pid == 0 {
        return None;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let _guard = WinHandleGuard(handle);
        let mut buf = vec![0u16; 512];
        let mut len = buf.len() as u32;
        QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len)
            .ok()?;
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        let basename = full.rsplit(['\\', '/']).next().unwrap_or(&full).trim();
        if basename.is_empty() {
            None
        } else {
            Some(basename.to_string())
        }
    }
}

#[cfg(target_os = "windows")]
fn read_token_integrity_rid(token: windows::Win32::Foundation::HANDLE) -> Option<u32> {
    use windows::Win32::Security::{
        GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TokenIntegrityLevel,
        TOKEN_MANDATORY_LABEL,
    };

    unsafe {
        let mut needed: u32 = 0;
        let _ = GetTokenInformation(token, TokenIntegrityLevel, None, 0, &mut needed);
        if needed == 0 || needed > 4096 {
            return None;
        }
        let mut buf = vec![0u8; needed as usize];
        GetTokenInformation(
            token,
            TokenIntegrityLevel,
            Some(buf.as_mut_ptr().cast()),
            needed,
            &mut needed,
        )
        .ok()?;
        let label = &*(buf.as_ptr() as *const TOKEN_MANDATORY_LABEL);
        let sid = label.Label.Sid;
        if sid.is_invalid() {
            return None;
        }
        let count_ptr = GetSidSubAuthorityCount(sid);
        if count_ptr.is_null() || *count_ptr == 0 {
            return None;
        }
        let rid_ptr = GetSidSubAuthority(sid, (*count_ptr as u32) - 1);
        if rid_ptr.is_null() {
            return None;
        }
        Some(*rid_ptr)
    }
}

#[cfg(target_os = "windows")]
fn current_process_integrity_rid() -> u32 {
    use std::sync::OnceLock;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Security::TOKEN_QUERY;
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    static SELF_RID: OnceLock<u32> = OnceLock::new();
    *SELF_RID.get_or_init(|| unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_ok() {
            let _guard = WinHandleGuard(token);
            if let Some(rid) = read_token_integrity_rid(token) {
                return rid;
            }
        }
        // Default to SECURITY_MANDATORY_MEDIUM_RID (0x2000).
        0x2000
    })
}

/// Returns true when the target process runs at a strictly higher Windows integrity level
/// than Qollect (e.g. Administrator vs standard user), where UIPI silently drops `SendInput`.
#[cfg(target_os = "windows")]
fn is_process_elevated_above_self(target_pid: u32) -> bool {
    use windows::Win32::Foundation::{ERROR_ACCESS_DENIED, HANDLE};
    use windows::Win32::Security::TOKEN_QUERY;
    use windows::Win32::System::Threading::{
        OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    if target_pid == 0 || target_pid == std::process::id() {
        return false;
    }

    let self_rid = current_process_integrity_rid();
    // Already running elevated (>= High IL 0x3000) can target standard and admin windows.
    if self_rid >= 0x3000 {
        return false;
    }

    unsafe {
        let proc_handle = match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, target_pid) {
            Ok(handle) => handle,
            Err(err) => return err.code() == ERROR_ACCESS_DENIED.to_hresult(),
        };
        let _proc_guard = WinHandleGuard(proc_handle);

        let mut token = HANDLE::default();
        match OpenProcessToken(proc_handle, TOKEN_QUERY, &mut token) {
            Ok(()) => {
                let _token_guard = WinHandleGuard(token);
                read_token_integrity_rid(token)
                    .map(|target_rid| target_rid > self_rid)
                    .unwrap_or(false)
            }
            Err(err) => err.code() == ERROR_ACCESS_DENIED.to_hresult(),
        }
    }
}

#[cfg(target_os = "windows")]
fn restore_pinned_window_no_activate(app: &tauri::AppHandle, main_hwnd_val: usize) {
    let app_for_gui = app.clone();
    let _ = app.run_on_main_thread(move || {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            IsWindow, SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE,
            SWP_NOSIZE, SWP_SHOWWINDOW, SW_SHOWNOACTIVATE,
        };

        let resolved_hwnd_val = if main_hwnd_val != 0 {
            main_hwnd_val
        } else {
            app_for_gui
                .get_webview_window(MAIN_WINDOW_LABEL)
                .and_then(|w| w.hwnd().ok())
                .map(|h| h.0 as usize)
                .unwrap_or(0)
        };

        if resolved_hwnd_val != 0 {
            unsafe {
                let hwnd = HWND(resolved_hwnd_val as *mut _);
                if IsWindow(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                    let _ = SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    );
                }
            }
        }
    });
}

#[tauri::command]
pub async fn try_paste_foreground(app: tauri::AppHandle) -> Result<AutoPasteResult, String> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
        use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
        use windows::Win32::UI::WindowsAndMessaging::{
            AllowSetForegroundWindow, BringWindowToTop, GetForegroundWindow, GetGUIThreadInfo,
            GetWindowThreadProcessId, IsChild, IsIconic, IsWindow, SetForegroundWindow, ShowWindow,
            GUITHREADINFO, SW_HIDE, SW_RESTORE,
        };

        // Cancel any in-flight copy-on-select task before switching focus and pasting.
        crate::copy_on_select::cancel_pending_copy();

        struct GuiFocusTransferOutcome {
            early_result: Option<AutoPasteResult>,
            main_hwnd_val: usize,
            target_hwnd_val: usize,
            target_pid: u32,
            target_exe: Option<String>,
            target_class: Option<String>,
            should_restore_pinned: bool,
            set_fg_ok: bool,
            attach_fg: bool,
            attach_target: bool,
            child_focus_restored: bool,
        }

        // Execute target resolution, UIPI guard, AttachThreadInput/SetForegroundWindow, and
        // window hide synchronously on the main GUI thread (which actually owns a Win32 message
        // queue and holds legal foreground transfer rights before hiding).
        let (tx, rx) = tokio::sync::oneshot::channel::<GuiFocusTransferOutcome>();
        let app_for_gui = app.clone();
        if let Err(err) = app.run_on_main_thread(move || {
            let main_window = app_for_gui.get_webview_window(MAIN_WINDOW_LABEL);
            let pinned_always_on_top = main_window
                .as_ref()
                .and_then(|w| w.is_always_on_top().ok())
                .unwrap_or(false);

            let mut main_hwnd_val = main_window
                .as_ref()
                .and_then(|w| w.hwnd().ok())
                .map(|h| h.0 as usize)
                .unwrap_or(0);

            if main_hwnd_val == 0 {
                unsafe {
                    let fg = GetForegroundWindow();
                    if !fg.is_invalid() {
                        let mut pid = 0;
                        GetWindowThreadProcessId(fg, Some(&mut pid));
                        if pid == std::process::id() {
                            main_hwnd_val = fg.0 as usize;
                        }
                    }
                }
            }

            let Some(tracked_target) =
                crate::window_lifecycle::resolve_external_paste_target(main_hwnd_val)
            else {
                let _ = tx.send(GuiFocusTransferOutcome {
                    early_result: Some(AutoPasteResult::failed("no_target_window")),
                    main_hwnd_val,
                    target_hwnd_val: 0,
                    target_pid: 0,
                    target_exe: None,
                    target_class: None,
                    should_restore_pinned: false,
                    set_fg_ok: false,
                    attach_fg: false,
                    attach_target: false,
                    child_focus_restored: false,
                });
                return;
            };

            let target_hwnd_val = tracked_target.hwnd;
            let saved_focus_hwnd_val = tracked_target.focus_hwnd;
            let target_hwnd = HWND(target_hwnd_val as *mut _);

            let mut target_pid: u32 = 0;
            let target_tid = unsafe { GetWindowThreadProcessId(target_hwnd, Some(&mut target_pid)) };
            let target_exe = get_process_exe_name(target_pid);
            let target_class = get_window_class_name(target_hwnd);

            // Detect UIPI elevation mismatch BEFORE hiding Qollect so the user immediately sees
            // the copy-only diagnostic instead of silent SendInput drop into an admin window.
            if is_process_elevated_above_self(target_pid) {
                let _ = tx.send(GuiFocusTransferOutcome {
                    early_result: Some(AutoPasteResult {
                        pasted: false,
                        reason: "target_elevated_uipi".to_string(),
                        target_exe,
                        target_class,
                        actual_fg_exe: None,
                        actual_fg_class: None,
                        focus_ready: false,
                        is_elevated: true,
                        settle_ms: 0,
                        shortcut_used: None,
                    }),
                    main_hwnd_val,
                    target_hwnd_val,
                    target_pid,
                    target_exe: None,
                    target_class: None,
                    should_restore_pinned: false,
                    set_fg_ok: false,
                    attach_fg: false,
                    attach_target: false,
                    child_focus_restored: false,
                });
                return;
            }

            let transfer_focus_on_gui_thread = |restore_child_focus: bool| -> (bool, bool, bool, bool) {
                unsafe {
                    if !IsWindow(target_hwnd).as_bool() {
                        return (false, false, false, false);
                    }
                    if target_pid != 0 {
                        let _ = AllowSetForegroundWindow(target_pid);
                    }
                    if IsIconic(target_hwnd).as_bool() {
                        let _ = ShowWindow(target_hwnd, SW_RESTORE);
                    }

                    let our_gui_tid = GetCurrentThreadId();
                    let current_fg = GetForegroundWindow();
                    let fg_tid = if !current_fg.is_invalid() {
                        GetWindowThreadProcessId(current_fg, None)
                    } else {
                        0
                    };

                    let attached_fg = if fg_tid != 0 && fg_tid != our_gui_tid {
                        AttachThreadInput(our_gui_tid, fg_tid, true).as_bool()
                    } else {
                        false
                    };
                    let attached_target =
                        if target_tid != 0 && target_tid != our_gui_tid && target_tid != fg_tid {
                            AttachThreadInput(our_gui_tid, target_tid, true).as_bool()
                        } else {
                            false
                        };

                    let _ = BringWindowToTop(target_hwnd);
                    let set_fg_ok = SetForegroundWindow(target_hwnd).as_bool();

                    let mut child_focus_restored = false;
                    if restore_child_focus && saved_focus_hwnd_val != 0 && target_tid != 0 {
                        let mut gui = GUITHREADINFO {
                            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
                            ..Default::default()
                        };
                        let needs_child_focus = GetGUIThreadInfo(target_tid, &mut gui)
                            .map(|_| gui.hwndFocus.is_invalid())
                            .unwrap_or(false);
                        if needs_child_focus {
                            let child_hwnd = HWND(saved_focus_hwnd_val as *mut _);
                            if IsWindow(child_hwnd).as_bool()
                                && IsChild(target_hwnd, child_hwnd).as_bool()
                            {
                                child_focus_restored = SetFocus(child_hwnd).is_ok();
                            }
                        }
                    }

                    if attached_target {
                        let _ = AttachThreadInput(our_gui_tid, target_tid, false);
                    }
                    if attached_fg {
                        let _ = AttachThreadInput(our_gui_tid, fg_tid, false);
                    }
                    (set_fg_ok, attached_fg, attached_target, child_focus_restored)
                }
            };

            // 1. Transfer foreground authority BEFORE hiding Qollect while our GUI thread still
            //    legally owns Windows foreground lock.
            let (mut set_fg_ok, mut attach_fg, mut attach_target, mut child_focus_restored) =
                transfer_focus_on_gui_thread(true);

            // 2. Hide Qollect (temporarily if pinned) so it cannot obscure the caret or eat input.
            let should_restore_pinned = pinned_always_on_top && main_window.is_some();
            if main_hwnd_val != 0 {
                unsafe {
                    let _ = ShowWindow(HWND(main_hwnd_val as *mut _), SW_HIDE);
                }
            } else {
                hide_main_window(&app_for_gui);
            }

            // 3. One bounded reinforcement pass on the SAME GUI thread if hiding shifted Z-order.
            let fg_after_hide = unsafe { GetForegroundWindow() };
            if fg_after_hide != target_hwnd {
                let (ok2, af2, at2, cf2) = transfer_focus_on_gui_thread(true);
                set_fg_ok = set_fg_ok || ok2;
                attach_fg = attach_fg || af2;
                attach_target = attach_target || at2;
                child_focus_restored = child_focus_restored || cf2;
            }

            let _ = tx.send(GuiFocusTransferOutcome {
                early_result: None,
                main_hwnd_val,
                target_hwnd_val,
                target_pid,
                target_exe,
                target_class,
                should_restore_pinned,
                set_fg_ok,
                attach_fg,
                attach_target,
                child_focus_restored,
            });
        }) {
            crate::crash_log::log_runtime(
                "WARN",
                "auto_paste",
                &format!("failed to dispatch focus transfer onto main GUI thread: {}", err),
            );
            return Ok(AutoPasteResult::failed("gui_dispatch_failed"));
        }

        let outcome = match rx.await {
            Ok(outcome) => outcome,
            Err(_) => {
                crate::crash_log::log_runtime(
                    "WARN",
                    "auto_paste",
                    "main GUI thread dropped focus transfer channel",
                );
                return Ok(AutoPasteResult::failed("gui_dispatch_failed"));
            }
        };

        if let Some(early) = outcome.early_result {
            crate::crash_log::log_runtime(
                "WARN",
                "auto_paste",
                &format!(
                    "aborted before focus transfer: reason={}, target_exe={:?}, target_class={:?}, elevated={}",
                    early.reason, early.target_exe, early.target_class, early.is_elevated
                ),
            );
            return Ok(early);
        }

        // 4. Poll until foreground reaches the target HWND (or a valid visible window belonging
        //    to the exact same target PID, e.g. multi-window Electron/Office/IM hosts).
        let mut focus_ready = false;
        for _ in 0..18 {
            let matched = unsafe {
                let current_fg = GetForegroundWindow();
                if current_fg.is_invalid() {
                    false
                } else if (current_fg.0 as usize) == outcome.target_hwnd_val {
                    true
                } else {
                    let mut fg_pid: u32 = 0;
                    GetWindowThreadProcessId(current_fg, Some(&mut fg_pid));
                    fg_pid != 0
                        && fg_pid == outcome.target_pid
                        && crate::window_lifecycle::is_valid_external_target(current_fg)
                }
            };
            if matched {
                focus_ready = true;
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(15)).await;
        }

        let (actual_fg_pid, actual_fg_exe, actual_fg_class) = unsafe {
            let current_fg = GetForegroundWindow();
            if current_fg.is_invalid() {
                (0u32, None, None)
            } else {
                let mut pid: u32 = 0;
                GetWindowThreadProcessId(current_fg, Some(&mut pid));
                (pid, get_process_exe_name(pid), get_window_class_name(current_fg))
            }
        };

        // Never blindly fire Ctrl+V into an unrelated background window when target focus failed.
        if !focus_ready {
            let is_self_or_shell = actual_fg_pid == 0
                || actual_fg_pid == std::process::id()
                || actual_fg_class
                    .as_deref()
                    .map(crate::window_lifecycle::is_ignored_shell_class)
                    .unwrap_or(false);
            let reason = if is_self_or_shell {
                "focus_transfer_failed"
            } else {
                "foreground_mismatch"
            };
            crate::crash_log::log_runtime(
                "WARN",
                "auto_paste",
                &format!(
                    "aborted paste ({}): target={:?}/{:?} (pid={}), actual_fg={:?}/{:?} (pid={}), set_fg_ok={}, attach_fg={}, attach_target={}, pinned={}",
                    reason,
                    outcome.target_exe,
                    outcome.target_class,
                    outcome.target_pid,
                    actual_fg_exe,
                    actual_fg_class,
                    actual_fg_pid,
                    outcome.set_fg_ok,
                    outcome.attach_fg,
                    outcome.attach_target,
                    outcome.should_restore_pinned
                ),
            );
            if outcome.should_restore_pinned {
                restore_pinned_window_no_activate(&app, outcome.main_hwnd_val);
            }
            return Ok(AutoPasteResult {
                pasted: false,
                reason: reason.to_string(),
                target_exe: outcome.target_exe,
                target_class: outcome.target_class,
                actual_fg_exe,
                actual_fg_class,
                focus_ready: false,
                is_elevated: false,
                settle_ms: 0,
                shortcut_used: None,
            });
        }

        // 5. Wait an adaptive settle period matching the target process class (RDP/VDI > Electron > Win32).
        let effective_exe = actual_fg_exe.as_deref().or(outcome.target_exe.as_deref());
        let (settle_ms, shortcut) = compute_paste_strategy(effective_exe);
        tokio::time::sleep(std::time::Duration::from_millis(settle_ms)).await;

        let paste_result =
            tokio::task::spawn_blocking(move || send_paste_shortcut_input(shortcut))
                .await
                .map_err(|e| format!("Paste simulation task failed: {}", e))
                .and_then(|res| res.map_err(|e| format!("Failed to simulate paste: {}", e)));

        if outcome.should_restore_pinned {
            let restore_delay_ms = settle_ms.max(140) + 60;
            tokio::time::sleep(std::time::Duration::from_millis(restore_delay_ms)).await;
            restore_pinned_window_no_activate(&app, outcome.main_hwnd_val);
        }

        match paste_result {
            Ok(()) => {
                crate::crash_log::log_runtime(
                    "INFO",
                    "auto_paste",
                    &format!(
                        "pasted: target={:?}/{:?}, actual_fg={:?}/{:?}, shortcut={}, settle_ms={}, pinned={}, child_focus_restored={}",
                        outcome.target_exe,
                        outcome.target_class,
                        actual_fg_exe,
                        actual_fg_class,
                        shortcut.as_str(),
                        settle_ms,
                        outcome.should_restore_pinned,
                        outcome.child_focus_restored
                    ),
                );
                Ok(AutoPasteResult {
                    pasted: true,
                    reason: "ok".to_string(),
                    target_exe: outcome.target_exe,
                    target_class: outcome.target_class,
                    actual_fg_exe,
                    actual_fg_class,
                    focus_ready: true,
                    is_elevated: false,
                    settle_ms,
                    shortcut_used: Some(shortcut.as_str().to_string()),
                })
            }
            Err(err) => {
                crate::crash_log::log_runtime(
                    "WARN",
                    "auto_paste",
                    &format!(
                        "send_paste_shortcut_input failed: err={}, target={:?}, shortcut={}",
                        err,
                        outcome.target_exe,
                        shortcut.as_str()
                    ),
                );
                Ok(AutoPasteResult {
                    pasted: false,
                    reason: "send_input_failed".to_string(),
                    target_exe: outcome.target_exe,
                    target_class: outcome.target_class,
                    actual_fg_exe,
                    actual_fg_class,
                    focus_ready: true,
                    is_elevated: false,
                    settle_ms,
                    shortcut_used: Some(shortcut.as_str().to_string()),
                })
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        Ok(AutoPasteResult::failed("unsupported_platform"))
    }
}

#[tauri::command]
pub async fn save_image_as(
    manager: State<'_, Arc<ClipboardManager>>,
    id: String,
) -> Result<String, String> {
    let item = manager
        .get_item_by_id(&id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Item not found".to_string())?;

    if item.type_ != "image" {
        return Err("Only image types can be saved".to_string());
    }

    let source_path = image_source_path(&item)?;
    let source = Path::new(&source_path);
    if !crate::core::safe_open::is_path_within_dir(source, manager.image_dir()) {
        return Err("Image path outside managed image directory".to_string());
    }
    if !source.exists() {
        return Err("Image file not found".to_string());
    }

    let suggested_name = source
        .file_name()
        .and_then(|name| name.to_str())
        .map(ToString::to_string)
        .unwrap_or_else(|| "image.png".to_string());

    let extension = source
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("png")
        .to_string();

    let source_buf = source.to_path_buf();
    let save_path = tokio::task::spawn_blocking(move || -> Result<std::path::PathBuf, String> {
        let chosen = rfd::FileDialog::new()
            .set_file_name(&suggested_name)
            .add_filter("Image", &[extension.as_str()])
            .save_file()
            .ok_or_else(|| "CANCELLED".to_string())?;
        std::fs::copy(&source_buf, &chosen)
            .map_err(|e| format!("Failed to save image: {}", e))?;
        Ok(chosen)
    })
    .await
    .map_err(|e| format!("Save image task failed: {}", e))??;

    Ok(save_path.to_string_lossy().to_string())
}

fn first_file_target(content: &str) -> Result<String, String> {
    content
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(ToString::to_string)
        .ok_or_else(|| "File path is empty".to_string())
}

fn image_source_path(item: &ClipboardItem) -> Result<String, String> {
    let image_paths = item
        .image_paths
        .as_deref()
        .ok_or_else(|| "Image path is empty".to_string())?;

    if let Ok(value) = serde_json::from_str::<serde_json::Value>(image_paths) {
        if let Some(path) = value.get("original").and_then(|v| v.as_str()) {
            let trimmed = path.trim();
            if !trimmed.is_empty() {
                return Ok(trimmed.to_string());
            }
        }

        if let Some(path) = value.get("raw").and_then(|v| v.as_str()) {
            let trimmed = path.trim();
            if !trimmed.is_empty() {
                return Ok(trimmed.to_string());
            }
        }
    }

    let trimmed = image_paths.trim();
    if trimmed.is_empty() {
        return Err("Image path is empty".to_string());
    }

    Ok(trimmed.to_string())
}

#[cfg(target_os = "windows")]
fn send_paste_shortcut_input(
    shortcut: PasteShortcut,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    use std::time::Duration;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, GetKeyboardLayout, MapVirtualKeyExW, SendInput, INPUT, INPUT_0,
        INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP,
        MAPVK_VK_TO_VSC, VIRTUAL_KEY, VK_CONTROL, VK_INSERT, VK_LBUTTON, VK_LCONTROL, VK_LMENU,
        VK_LSHIFT, VK_LWIN, VK_MENU, VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    const VK_V_KEY: u16 = 0x56;
    const VK_MENU_MASK_KEY: u16 = 0xE8; // Unassigned VK used to suppress Alt-Up Win32 menu bar activation
    const FALLBACK_SCAN_LCTRL: u16 = 0x1D;
    const FALLBACK_SCAN_LSHIFT: u16 = 0x2A;
    const FALLBACK_SCAN_V: u16 = 0x2F;
    const FALLBACK_SCAN_INSERT: u16 = 0x52;
    const QOLLECT_PASTE_EXTRA_INFO: usize = crate::copy_on_select::QOLLECT_PASTE_EXTRA_INFO;

    // Serialize all synthetic keyboard chords with copy-on-select so VK_LCONTROL is never interleaved.
    let _synthetic_input_guard = crate::copy_on_select::lock_synthetic_input();
    crate::copy_on_select::cancel_pending_copy();

    fn send_key_event(
        vk: u16,
        scan: u16,
        key_up: bool,
        extended: bool,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        let mut flags = KEYBD_EVENT_FLAGS(0);
        if key_up {
            flags |= KEYEVENTF_KEYUP;
        }
        if extended {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }

        let input = INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(vk),
                    wScan: scan,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: QOLLECT_PASTE_EXTRA_INFO,
                },
            },
        };

        let sent = unsafe { SendInput(&[input], std::mem::size_of::<INPUT>() as i32) };
        if sent != 1 {
            return Err(format!("SendInput failed for vk {}, sent {}", vk, sent).into());
        }
        Ok(())
    }

    struct KeyReleaseGuard {
        vk: u16,
        scan: u16,
        extended: bool,
        active: bool,
    }

    impl Drop for KeyReleaseGuard {
        fn drop(&mut self) {
            if self.active {
                let _ = send_key_event(self.vk, self.scan, true, self.extended);
                self.active = false;
            }
        }
    }

    let modifiers: [(VIRTUAL_KEY, bool); 11] = [
        (VK_MENU, false),
        (VK_LMENU, false),
        (VK_RMENU, true),
        (VK_CONTROL, false),
        (VK_LCONTROL, false),
        (VK_RCONTROL, true),
        (VK_SHIFT, false),
        (VK_LSHIFT, false),
        (VK_RSHIFT, false),
        (VK_LWIN, true),
        (VK_RWIN, true),
    ];

    // 1. Wait until physical left mouse button from double-click is released.
    unsafe {
        for _ in 0..16 {
            if (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) == 0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }

        // 2. Give lingering physical modifiers (e.g. Alt from Alt+X) a short natural release
        //    window before synthesizing keyups, avoiding menu-bar misfires in classic Win32 apps.
        for _ in 0..15 {
            let any_down = modifiers
                .iter()
                .any(|(vk, _)| (GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000) != 0);
            if !any_down {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }

        // If Alt is still held, send an unassigned mask key before Alt-Up so Windows never
        // translates the synthetic Alt release into WM_SYSCOMMAND(SC_KEYMENU) menu focus.
        let alt_still_down = [VK_MENU, VK_LMENU, VK_RMENU]
            .iter()
            .any(|vk| (GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000) != 0);
        if alt_still_down {
            let _ = send_key_event(VK_MENU_MASK_KEY, 0, false, false);
            let _ = send_key_event(VK_MENU_MASK_KEY, 0, true, false);
        }

        let mut released_any_modifier = false;
        for (modifier, is_extended) in modifiers {
            if (GetAsyncKeyState(modifier.0 as i32) as u16 & 0x8000) != 0 {
                let _ = send_key_event(modifier.0, 0, true, is_extended);
                released_any_modifier = true;
            }
        }
        if released_any_modifier {
            std::thread::sleep(Duration::from_millis(15));
        }
    }

    // Resolve the target foreground thread's active keyboard layout (HKL) so scancodes match
    // non-QWERTY layouts (e.g. Dvorak/Colemak/AZERTY) in the destination window.
    let target_hkl = unsafe {
        let fg = GetForegroundWindow();
        let target_tid = if !fg.is_invalid() {
            GetWindowThreadProcessId(fg, None)
        } else {
            0
        };
        GetKeyboardLayout(target_tid)
    };

    let map_scan = |vk: u16, fallback: u16| -> u16 {
        let mapped = unsafe { MapVirtualKeyExW(vk as u32, MAPVK_VK_TO_VSC, target_hkl) as u16 };
        if mapped != 0 {
            mapped
        } else {
            fallback
        }
    };

    match shortcut {
        PasteShortcut::CtrlV => {
            let scan_ctrl = map_scan(VK_LCONTROL.0, FALLBACK_SCAN_LCTRL);
            let scan_v = map_scan(VK_V_KEY, FALLBACK_SCAN_V);

            send_key_event(VK_LCONTROL.0, scan_ctrl, false, false)?;
            let ctrl_guard = KeyReleaseGuard {
                vk: VK_LCONTROL.0,
                scan: scan_ctrl,
                extended: false,
                active: true,
            };
            std::thread::sleep(Duration::from_millis(20));

            send_key_event(VK_V_KEY, scan_v, false, false)?;
            let mut v_guard = KeyReleaseGuard {
                vk: VK_V_KEY,
                scan: scan_v,
                extended: false,
                active: true,
            };
            std::thread::sleep(Duration::from_millis(15));
            let v_up_res = send_key_event(VK_V_KEY, scan_v, true, false);
            if v_up_res.is_ok() {
                v_guard.active = false;
            }
            drop(v_guard);
            v_up_res?;

            std::thread::sleep(Duration::from_millis(30));
            drop(ctrl_guard);
        }
        PasteShortcut::CtrlShiftV => {
            let scan_ctrl = map_scan(VK_LCONTROL.0, FALLBACK_SCAN_LCTRL);
            let scan_shift = map_scan(VK_LSHIFT.0, FALLBACK_SCAN_LSHIFT);
            let scan_v = map_scan(VK_V_KEY, FALLBACK_SCAN_V);

            send_key_event(VK_LCONTROL.0, scan_ctrl, false, false)?;
            let ctrl_guard = KeyReleaseGuard {
                vk: VK_LCONTROL.0,
                scan: scan_ctrl,
                extended: false,
                active: true,
            };
            send_key_event(VK_LSHIFT.0, scan_shift, false, false)?;
            let shift_guard = KeyReleaseGuard {
                vk: VK_LSHIFT.0,
                scan: scan_shift,
                extended: false,
                active: true,
            };
            std::thread::sleep(Duration::from_millis(20));

            send_key_event(VK_V_KEY, scan_v, false, false)?;
            let mut v_guard = KeyReleaseGuard {
                vk: VK_V_KEY,
                scan: scan_v,
                extended: false,
                active: true,
            };
            std::thread::sleep(Duration::from_millis(15));
            let v_up_res = send_key_event(VK_V_KEY, scan_v, true, false);
            if v_up_res.is_ok() {
                v_guard.active = false;
            }
            drop(v_guard);
            v_up_res?;

            std::thread::sleep(Duration::from_millis(30));
            drop(shift_guard);
            drop(ctrl_guard);
        }
        PasteShortcut::ShiftInsert => {
            let scan_shift = map_scan(VK_LSHIFT.0, FALLBACK_SCAN_LSHIFT);
            let scan_insert = map_scan(VK_INSERT.0, FALLBACK_SCAN_INSERT);

            send_key_event(VK_LSHIFT.0, scan_shift, false, false)?;
            let shift_guard = KeyReleaseGuard {
                vk: VK_LSHIFT.0,
                scan: scan_shift,
                extended: false,
                active: true,
            };
            std::thread::sleep(Duration::from_millis(20));

            send_key_event(VK_INSERT.0, scan_insert, false, true)?;
            let mut ins_guard = KeyReleaseGuard {
                vk: VK_INSERT.0,
                scan: scan_insert,
                extended: true,
                active: true,
            };
            std::thread::sleep(Duration::from_millis(15));
            let ins_up_res = send_key_event(VK_INSERT.0, scan_insert, true, true);
            if ins_up_res.is_ok() {
                ins_guard.active = false;
            }
            drop(ins_guard);
            ins_up_res?;

            std::thread::sleep(Duration::from_millis(30));
            drop(shift_guard);
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn reveal_in_folder(
    manager: State<'_, Arc<ClipboardManager>>,
    id: String,
) -> Result<(), String> {
    let item = manager
        .get_item_by_id(&id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Item not found".to_string())?;

    enum RevealTarget {
        File(String),
        Image {
            path: String,
            image_dir: std::path::PathBuf,
        },
    }

    let target = match item.type_.as_str() {
        "file" => RevealTarget::File(first_file_target(
            item.content
                .as_deref()
                .ok_or_else(|| "File path is empty".to_string())?,
        )?),
        "image" => RevealTarget::Image {
            path: image_source_path(&item)?,
            image_dir: manager.image_dir().to_path_buf(),
        },
        _ => return Err("Only file and image types can be revealed".to_string()),
    };

    tokio::task::spawn_blocking(move || {
        let canonical = match target {
            RevealTarget::File(target_path) => {
                crate::core::safe_open::canonicalize_non_unc_path(&target_path)?
            }
            RevealTarget::Image { path, image_dir } => {
                let canonical = crate::core::safe_open::canonicalize_non_unc_path(&path)?;
                if !crate::core::safe_open::is_path_within_dir(&canonical, &image_dir) {
                    return Err("Image path outside managed image directory".to_string());
                }
                canonical
            }
        };
        reveal_path_in_explorer(&canonical)
    })
    .await
    .map_err(|e| format!("Reveal task failed: {}", e))?
}

fn reveal_path_in_explorer(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let path_str = path.to_string_lossy();
        let clean = path_str.strip_prefix("\\\\?\\").unwrap_or(&path_str);
        if clean.contains('"') || clean.chars().any(|c| c.is_control()) {
            return Err("Invalid characters in file path".to_string());
        }
        std::process::Command::new("explorer")
            .raw_arg(format!("/select,\"{}\"", clean))
            .spawn()
            .map_err(|e| format!("Failed to reveal in folder: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to reveal in folder: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        if let Some(parent) = path.parent() {
            std::process::Command::new("xdg-open")
                .arg(parent)
                .spawn()
                .map_err(|e| format!("Failed to reveal in folder: {}", e))?;
        } else {
            return Err("Cannot determine parent folder".to_string());
        }
    }

    Ok(())
}

#[derive(Serialize)]
pub struct FilePreviewData {
    pub exists: bool,
    pub file_path: String,
    pub file_name: String,
    pub parent_dir: String,
    pub extension: String,
    pub file_size: u64,
    pub is_directory: bool,
    pub is_text_file: bool,
    pub text_content: Option<String>,
    pub text_truncated: bool,
}

const TEXT_EXTS: &[&str] = &[
    "txt", "md", "markdown", "json", "jsonc", "csv", "tsv", "log", "xml", "yaml", "yml", "toml",
    "ini", "conf", "cfg", "env", "js", "mjs", "cjs", "ts", "jsx", "tsx", "py", "rs", "go", "java",
    "c", "cpp", "h", "hpp", "sh", "zsh", "bash", "bat", "ps1", "html", "css", "scss", "sql",
];

fn is_text_preview_extension(ext: &str) -> bool {
    let lower = ext.to_ascii_lowercase();
    TEXT_EXTS.contains(&lower.as_str())
}

fn strip_windows_verbatim_prefix(raw: &str) -> String {
    raw.strip_prefix(r"\\?\")
        .filter(|s| !s.starts_with("UNC\\"))
        .unwrap_or(raw)
        .to_string()
}

fn extract_path_parts(path: &Path) -> (String, String, String) {
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(str::to_string)
        .unwrap_or_else(|| strip_windows_verbatim_prefix(&path.to_string_lossy()));
    let parent_dir = path
        .parent()
        .map(|p| strip_windows_verbatim_prefix(&p.to_string_lossy()))
        .unwrap_or_default();
    let extension = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    (file_name, parent_dir, extension)
}

const MAX_TEXT_READ: u64 = 1024 * 1024; // 1MB
const TEXT_PREVIEW_BYTES: usize = 4096; // 4KB

#[tauri::command]
pub async fn preview_file(
    file_path: String,
    include_text_preview: Option<bool>,
) -> Result<FilePreviewData, String> {
    let trimmed = file_path.trim().to_string();
    if trimmed.is_empty() {
        return Err("File path is empty".to_string());
    }
    if crate::core::safe_open::is_unc_or_network_path(&trimmed) {
        return Err("Previewing remote UNC/network paths is blocked for security".to_string());
    }

    let allow_text_read = include_text_preview.unwrap_or(false);
    let path_for_io = trimmed.clone();
    tokio::task::spawn_blocking(move || -> Result<FilePreviewData, String> {
        let canonical = match crate::core::safe_open::canonicalize_non_unc_path(&path_for_io) {
            Ok(path) => path,
            Err(err) => {
                if err.contains("blocked for security") {
                    return Err(err);
                }
                let (file_name, parent_dir, extension) = extract_path_parts(Path::new(&path_for_io));
                return Ok(FilePreviewData {
                    exists: false,
                    file_path: path_for_io,
                    file_name,
                    parent_dir,
                    extension,
                    file_size: 0,
                    is_directory: false,
                    is_text_file: false,
                    text_content: None,
                    text_truncated: false,
                });
            }
        };

        if crate::core::safe_open::is_sensitive_app_data_path(&canonical) {
            return Err(
                "Previewing internal application data files is blocked for security".to_string(),
            );
        }

        let metadata = match std::fs::metadata(&canonical) {
            Ok(meta) => meta,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                let (file_name, parent_dir, extension) = extract_path_parts(Path::new(&path_for_io));
                return Ok(FilePreviewData {
                    exists: false,
                    file_path: path_for_io,
                    file_name,
                    parent_dir,
                    extension,
                    file_size: 0,
                    is_directory: false,
                    is_text_file: false,
                    text_content: None,
                    text_truncated: false,
                });
            }
            Err(err) => return Err(format!("Cannot read file: {}", err)),
        };

        let file_size = metadata.len();
        let is_directory = metadata.is_dir();
        if !is_directory && !metadata.is_file() {
            return Err("Previewing special device or pipe files is not supported".to_string());
        }

        let (file_name, parent_dir, extension) = extract_path_parts(&canonical);
        let is_text_file = !is_directory && is_text_preview_extension(&extension);

        let (text_content, text_truncated) = if allow_text_read
            && is_text_file
            && file_size <= MAX_TEXT_READ
        {
            match std::fs::File::open(&canonical) {
                Ok(file) => {
                    let mut buf = Vec::with_capacity(TEXT_PREVIEW_BYTES + 1);
                    match file
                        .take((TEXT_PREVIEW_BYTES + 1) as u64)
                        .read_to_end(&mut buf)
                    {
                        Ok(_) => {
                            let truncated = buf.len() > TEXT_PREVIEW_BYTES;
                            let safe_len = if truncated {
                                utf8_safe_prefix_len(&buf, TEXT_PREVIEW_BYTES)
                            } else {
                                buf.len()
                            };
                            let slice = &buf[..safe_len];
                            if slice.contains(&0) {
                                (None, false)
                            } else {
                                (Some(String::from_utf8_lossy(slice).to_string()), truncated)
                            }
                        }
                        Err(_) => (None, false),
                    }
                }
                Err(_) => (None, false),
            }
        } else {
            (None, false)
        };

        Ok(FilePreviewData {
            exists: true,
            file_path: path_for_io,
            file_name,
            parent_dir,
            extension,
            file_size,
            is_directory,
            is_text_file,
            text_content,
            text_truncated,
        })
    })
    .await
    .map_err(|e| format!("Preview task failed: {}", e))?
}

fn utf8_safe_prefix_len(buf: &[u8], max_len: usize) -> usize {
    if buf.len() <= max_len {
        return buf.len();
    }
    let mut end = max_len;
    let min_end = max_len.saturating_sub(3);
    while end > min_end && (buf[end] & 0b1100_0000) == 0b1000_0000 {
        end -= 1;
    }
    if (buf[end] & 0b1100_0000) == 0b1000_0000 {
        max_len
    } else {
        end
    }
}

#[tauri::command]
pub async fn open_file_path(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || crate::core::safe_open::open_local_file_safely(&path))
        .await
        .map_err(|e| format!("Open file task failed: {}", e))?
}

#[tauri::command]
pub async fn reveal_file_path(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let canonical = crate::core::safe_open::canonicalize_non_unc_path(&path)?;
        reveal_path_in_explorer(&canonical)
    })
    .await
    .map_err(|e| format!("Reveal file task failed: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_safe_prefix_len_never_splits_multibyte_chars() {
        let s = "a中文😀b";
        let bytes = s.as_bytes();
        // 'a' (1) + '中' (3) + '文' (3) + '😀' (4) + 'b' (1) = 12 bytes
        assert_eq!(utf8_safe_prefix_len(bytes, 1), 1);
        assert_eq!(utf8_safe_prefix_len(bytes, 2), 1); // mid '中'
        assert_eq!(utf8_safe_prefix_len(bytes, 3), 1); // mid '中'
        assert_eq!(utf8_safe_prefix_len(bytes, 4), 4); // exact after '中'
        assert_eq!(utf8_safe_prefix_len(bytes, 8), 7); // mid '😀'
        assert_eq!(utf8_safe_prefix_len(bytes, 10), 7); // mid '😀'
        assert_eq!(utf8_safe_prefix_len(bytes, 11), 11); // exact after '😀'
        assert_eq!(utf8_safe_prefix_len(&[0x80, 0x80, 0x80, 0x80, 0x80], 4), 4);
    }

    #[test]
    fn clamps_negative_and_excessive_query_limits_safely() {
        assert_eq!(clamp_i32_limit(-1, MAX_RECENT_ITEMS_LIMIT), 1);
        assert_eq!(clamp_i32_limit(0, MAX_RECENT_ITEMS_LIMIT), 1);
        assert_eq!(clamp_i32_limit(i32::MIN, MAX_RECENT_ITEMS_LIMIT), 1);
        assert_eq!(
            clamp_i32_limit(i32::MAX, MAX_RECENT_ITEMS_LIMIT),
            MAX_RECENT_ITEMS_LIMIT
        );
        assert_eq!(clamp_i32_limit(50, MAX_RECENT_ITEMS_LIMIT), 50);

        assert_eq!(clamp_usize_limit(None, 200, MAX_SEARCH_ITEMS_LIMIT), 200);
        assert_eq!(clamp_usize_limit(Some(-1), 200, MAX_SEARCH_ITEMS_LIMIT), 1);
        assert_eq!(
            clamp_usize_limit(Some(i32::MIN), 1000, MAX_SEARCH_ITEM_IDS_LIMIT),
            1
        );
        assert_eq!(
            clamp_usize_limit(Some(999_999), 200, MAX_SEARCH_ITEMS_LIMIT),
            MAX_SEARCH_ITEMS_LIMIT as usize
        );
    }

    #[test]
    fn text_preview_extension_classification_excludes_binary_and_media() {
        assert!(is_text_preview_extension("txt"));
        assert!(is_text_preview_extension("MD"));
        assert!(is_text_preview_extension("json"));
        assert!(is_text_preview_extension("log"));
        assert!(!is_text_preview_extension("pdf"));
        assert!(!is_text_preview_extension("mp4"));
        assert!(!is_text_preview_extension("png"));
        assert!(!is_text_preview_extension("zip"));
        assert!(!is_text_preview_extension(""));
    }

    #[test]
    fn extract_path_parts_normalizes_verbatim_prefix() {
        let (name, parent, ext) = extract_path_parts(Path::new("/tmp/docs/Report.PDF"));
        assert_eq!(name, "Report.PDF");
        assert_eq!(parent, "/tmp/docs");
        assert_eq!(ext, "pdf");
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\C:\Users\demo"),
            r"C:\Users\demo"
        );
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\UNC\server\share"),
            r"\\?\UNC\server\share"
        );
    }

    #[test]
    fn compute_paste_strategy_adapts_settle_time_and_terminal_shortcuts() {
        assert_eq!(
            compute_paste_strategy(Some("mstsc.exe")),
            (220, PasteShortcut::CtrlV)
        );
        assert_eq!(
            compute_paste_strategy(Some("SangforVDI.exe")),
            (220, PasteShortcut::CtrlV)
        );
        assert_eq!(
            compute_paste_strategy(Some("WindowsTerminal.exe")),
            (80, PasteShortcut::CtrlShiftV)
        );
        assert_eq!(
            compute_paste_strategy(Some("putty.exe")),
            (75, PasteShortcut::ShiftInsert)
        );
        assert_eq!(
            compute_paste_strategy(Some("Code.exe")),
            (95, PasteShortcut::CtrlV)
        );
        assert_eq!(
            compute_paste_strategy(Some("notepad.exe")),
            (65, PasteShortcut::CtrlV)
        );
        assert_eq!(compute_paste_strategy(None), (65, PasteShortcut::CtrlV));
    }

    #[test]
    fn auto_paste_result_serializes_structured_camel_case_fields() {
        let res = AutoPasteResult::failed("target_elevated_uipi");
        let val = serde_json::to_value(&res).expect("AutoPasteResult should serialize");
        assert_eq!(val["pasted"], false);
        assert_eq!(val["reason"], "target_elevated_uipi");
        assert_eq!(val["isElevated"], false);
        assert_eq!(val["focusReady"], false);
        assert_eq!(val["settleMs"], 0);
    }
}
