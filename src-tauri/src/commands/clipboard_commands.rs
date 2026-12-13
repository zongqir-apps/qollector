use crate::core::clipboard_manager::ClipboardManager;
use crate::core::models::{ClipboardItem, SearchFilters};
#[cfg(target_os = "windows")]
use crate::window_lifecycle::{hide_main_window, MAIN_WINDOW_LABEL};
use serde::Serialize;
use std::io::Read;
use std::path::Path;
use std::sync::Arc;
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

#[tauri::command]
pub async fn try_paste_foreground(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
        use windows::Win32::UI::WindowsAndMessaging::{
            AllowSetForegroundWindow, BringWindowToTop, GetClassNameW, GetForegroundWindow,
            GetWindowThreadProcessId, IsIconic, IsWindow, SetForegroundWindow, ShowWindow,
            SW_RESTORE, SW_SHOWNOACTIVATE,
        };

        // Cancel any in-flight copy-on-select task before switching focus and pasting.
        crate::copy_on_select::cancel_pending_copy();

        // 1. Capture our own foreground HWND while Qollect is still active (before hiding),
        //    so we hold legal foreground transfer rights and can restore pinned windows without
        //    stealing focus back later.
        let self_fg_hwnd_val: usize = unsafe {
            let fg = GetForegroundWindow();
            if !fg.is_invalid() {
                let mut pid = 0;
                GetWindowThreadProcessId(fg, Some(&mut pid));
                if pid == std::process::id() {
                    fg.0 as usize
                } else {
                    0
                }
            } else {
                0
            }
        };

        // 2. Resolve target external window: prefer continuously tracked last external HWND,
        //    falling back to the nearest visible external top-level window in Z-order.
        let mut target_hwnd_val = crate::window_lifecycle::get_last_external_active_window();
        let recorded_valid = if target_hwnd_val != 0 {
            unsafe { IsWindow(HWND(target_hwnd_val as *mut _)).as_bool() }
        } else {
            false
        };
        if !recorded_valid {
            target_hwnd_val =
                crate::window_lifecycle::find_fallback_external_window(self_fg_hwnd_val);
        }

        if target_hwnd_val == 0 {
            println!("[AutoPaste] No valid external target window found; copied only");
            return Ok(false);
        }

        let mut pinned_always_on_top = false;
        if let Some(main_window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
            pinned_always_on_top = main_window.is_always_on_top().unwrap_or(false);
        }

        // 3. Transfer foreground authority BEFORE hiding Qollect while our process still owns
        //    Windows foreground rights. Keep `HWND` strictly scoped to non-await blocks so the
        //    async Future remains `Send`.
        unsafe {
            let target_hwnd = HWND(target_hwnd_val as *mut _);
            let mut target_pid = 0;
            GetWindowThreadProcessId(target_hwnd, Some(&mut target_pid));
            if target_pid != 0 {
                let _ = AllowSetForegroundWindow(target_pid);
            }
            if IsIconic(target_hwnd).as_bool() {
                let _ = ShowWindow(target_hwnd, SW_RESTORE);
            }
            let _ = SetForegroundWindow(target_hwnd);
        }

        // 4. Hide Qollect (temporarily if pinned) so it cannot intercept focus or obscure caret.
        let mut should_restore_pinned_window = false;
        if pinned_always_on_top {
            if let Some(main_window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                let _ = main_window.hide();
                should_restore_pinned_window = true;
            }
        } else {
            hide_main_window(&app);
        }

        // 5. Reinforce activation if Windows did not switch foreground immediately.
        //    Attach the ACTUAL current foreground thread + our thread + target thread briefly,
        //    then ALWAYS detach before sending any keyboard input.
        unsafe {
            let target_hwnd = HWND(target_hwnd_val as *mut _);
            if GetForegroundWindow() != target_hwnd && IsWindow(target_hwnd).as_bool() {
                let our_tid = GetCurrentThreadId();
                let current_fg = GetForegroundWindow();
                let fg_tid = if !current_fg.is_invalid() {
                    GetWindowThreadProcessId(current_fg, None)
                } else {
                    0
                };
                let target_tid = GetWindowThreadProcessId(target_hwnd, None);

                let attached_fg = if fg_tid != 0 && fg_tid != our_tid {
                    AttachThreadInput(our_tid, fg_tid, true).as_bool()
                } else {
                    false
                };
                let attached_target =
                    if target_tid != 0 && target_tid != our_tid && target_tid != fg_tid {
                        AttachThreadInput(our_tid, target_tid, true).as_bool()
                    } else {
                        false
                    };

                let _ = BringWindowToTop(target_hwnd);
                let _ = SetForegroundWindow(target_hwnd);

                if attached_target {
                    let _ = AttachThreadInput(our_tid, target_tid, false);
                }
                if attached_fg {
                    let _ = AttachThreadInput(our_tid, fg_tid, false);
                }
            }
        }

        // 6. Wait for foreground transition to settle and verify focus actually left Qollect.
        let mut focus_ready = false;
        for _ in 0..16 {
            tokio::time::sleep(std::time::Duration::from_millis(15)).await;
            let reached_target = unsafe {
                let current_fg = GetForegroundWindow();
                !current_fg.is_invalid() && (current_fg.0 as usize) == target_hwnd_val
            };
            if reached_target {
                focus_ready = true;
                break;
            }
        }

        let foreground_is_external = unsafe {
            let current_fg = GetForegroundWindow();
            if current_fg.is_invalid() {
                false
            } else {
                let mut fg_pid = 0;
                GetWindowThreadProcessId(current_fg, Some(&mut fg_pid));
                if fg_pid == 0 || fg_pid == std::process::id() {
                    false
                } else {
                    let mut class_name = [0u16; 64];
                    let len = GetClassNameW(current_fg, &mut class_name);
                    if len > 0 {
                        let name = String::from_utf16_lossy(&class_name[..len as usize]);
                        !crate::window_lifecycle::is_ignored_shell_class(&name)
                    } else {
                        true
                    }
                }
            }
        };

        if !foreground_is_external {
            println!("[AutoPaste] Foreground did not switch to an external window; aborting paste");
            crate::crash_log::log_runtime(
                "WARN",
                "auto_paste",
                "foreground did not switch to an external window; aborted paste",
            );
            if should_restore_pinned_window {
                if self_fg_hwnd_val != 0 {
                    unsafe {
                        let _ = ShowWindow(HWND(self_fg_hwnd_val as *mut _), SW_SHOWNOACTIVATE);
                    }
                } else if let Some(main_window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                    let _ = main_window.show();
                    let _ = main_window.set_always_on_top(true);
                }
            }
            return Ok(false);
        }

        // Give target app event loop time to process WM_ACTIVATE and restore text caret.
        let settle_ms = if focus_ready { 45 } else { 60 };
        tokio::time::sleep(std::time::Duration::from_millis(settle_ms)).await;

        let paste_result = tokio::task::spawn_blocking(send_ctrl_v_input)
            .await
            .map_err(|e| format!("Paste simulation task failed: {}", e))
            .and_then(|res| res.map_err(|e| format!("Failed to simulate paste: {}", e)));

        if should_restore_pinned_window {
            tokio::time::sleep(std::time::Duration::from_millis(120)).await;
            if self_fg_hwnd_val != 0 {
                unsafe {
                    let _ = ShowWindow(HWND(self_fg_hwnd_val as *mut _), SW_SHOWNOACTIVATE);
                }
            } else if let Some(main_window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                let _ = main_window.show();
                let _ = main_window.set_always_on_top(true);
            }
        }
        paste_result?;
        return Ok(true);
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        // Keep behavior extensible: other platforms currently fallback to copy-only.
        Ok(false)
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
fn send_ctrl_v_input() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    use std::time::Duration;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, GetKeyboardLayout, MapVirtualKeyExW, SendInput, INPUT, INPUT_0,
        INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP,
        MAPVK_VK_TO_VSC, VIRTUAL_KEY, VK_LBUTTON, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN,
        VK_MENU, VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    const VK_V_KEY: u16 = 0x56;
    const FALLBACK_SCAN_LCTRL: u16 = 0x1D;
    const FALLBACK_SCAN_V: u16 = 0x2F;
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

    // Wait until the physical left mouse button from double-clicking is fully released
    // (apps ignore Ctrl+V while mouse-down state is still active).
    unsafe {
        for _ in 0..16 {
            if (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) == 0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }

        // Release any lingering physical non-Left-Ctrl modifiers (including Right Ctrl / AltGr)
        // with proper KEYEVENTF_EXTENDEDKEY flags to avoid distorting Ctrl+V.
        for (modifier, is_extended) in [
            (VK_MENU, false),
            (VK_LMENU, false),
            (VK_RMENU, true),
            (VK_RCONTROL, true),
            (VK_SHIFT, false),
            (VK_LSHIFT, false),
            (VK_RSHIFT, false),
            (VK_LWIN, true),
            (VK_RWIN, true),
        ] {
            if (GetAsyncKeyState(modifier.0 as i32) as u16 & 0x8000) != 0 {
                let _ = send_key_event(modifier.0, 0, true, is_extended);
            }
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

    let scan_ctrl = unsafe {
        let mapped = MapVirtualKeyExW(VK_LCONTROL.0 as u32, MAPVK_VK_TO_VSC, target_hkl) as u16;
        if mapped != 0 {
            mapped
        } else {
            FALLBACK_SCAN_LCTRL
        }
    };
    let scan_v = unsafe {
        let mapped = MapVirtualKeyExW(VK_V_KEY as u32, MAPVK_VK_TO_VSC, target_hkl) as u16;
        if mapped != 0 {
            mapped
        } else {
            FALLBACK_SCAN_V
        }
    };

    // 1. Press concrete Left Ctrl down and allow target window & IME to register modifier state.
    send_key_event(VK_LCONTROL.0, scan_ctrl, false, false)?;
    let ctrl_guard = KeyReleaseGuard {
        vk: VK_LCONTROL.0,
        scan: scan_ctrl,
        extended: false,
        active: true,
    };
    std::thread::sleep(Duration::from_millis(20));

    // 2. Press V down (guarded so early error/panic still releases V) -> brief hold -> release V up.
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

    // 3. Trailing hold before releasing Left Ctrl so async apps/IME never read Ctrl=up on V.
    std::thread::sleep(Duration::from_millis(30));
    drop(ctrl_guard);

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
pub struct DirectoryItem {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub size: u64,
    pub extension: String,
}

#[derive(Serialize)]
pub struct FilePreviewData {
    pub preview_type: String,
    pub file_path: String,
    pub file_name: String,
    pub file_size: u64,
    pub text_content: Option<String>,
    pub text_truncated: bool,
    pub is_directory: bool,
    pub directory_items: Option<Vec<DirectoryItem>>,
}

const IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "ico"];
const TEXT_EXTS: &[&str] = &[
    "txt", "md", "json", "csv", "log", "xml", "yaml", "yml", "toml", "ini", "conf", "js", "ts",
    "jsx", "tsx", "py", "rs", "go", "java", "c", "cpp", "h", "hpp", "sh", "bat", "ps1", "html",
    "css", "sql",
];
const AUDIO_EXTS: &[&str] = &["mp3", "wav", "ogg", "flac", "aac", "m4a", "wma"];
const VIDEO_EXTS: &[&str] = &["mp4", "webm", "mkv", "avi", "mov"];
const PDF_EXTS: &[&str] = &["pdf"];

fn classify_extension(ext: &str) -> &'static str {
    let lower = ext.to_ascii_lowercase();
    let lower = lower.as_str();
    if IMAGE_EXTS.contains(&lower) {
        "image"
    } else if TEXT_EXTS.contains(&lower) {
        "text"
    } else if AUDIO_EXTS.contains(&lower) {
        "audio"
    } else if VIDEO_EXTS.contains(&lower) {
        "video"
    } else if PDF_EXTS.contains(&lower) {
        "pdf"
    } else {
        "binary"
    }
}

const MAX_TEXT_READ: u64 = 5 * 1024 * 1024; // 5MB
const TEXT_PREVIEW_BYTES: usize = 10240; // 10KB

#[tauri::command]
pub async fn preview_file(
    app: tauri::AppHandle,
    file_path: String,
) -> Result<FilePreviewData, String> {
    let trimmed = file_path.trim().to_string();
    if trimmed.is_empty() {
        return Err("File path is empty".to_string());
    }
    if crate::core::safe_open::is_unc_or_network_path(&trimmed) {
        return Err("Previewing remote UNC/network paths is blocked for security".to_string());
    }

    let path_for_io = trimmed.clone();
    let (data, allow_asset_path) = tokio::task::spawn_blocking(move || -> Result<(FilePreviewData, Option<std::path::PathBuf>), String> {
        let canonical = crate::core::safe_open::canonicalize_non_unc_path(&path_for_io)?;
        if crate::core::safe_open::is_sensitive_app_data_path(&canonical) {
            return Err("Previewing internal application data files is blocked for security".to_string());
        }

        let file_name = canonical
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();

        let metadata = std::fs::metadata(&canonical)
            .map_err(|e| format!("Cannot read file: {}", e))?;
        let file_size = metadata.len();
        let is_directory = metadata.is_dir();
        if !is_directory && !metadata.is_file() {
            return Err("Previewing special device or pipe files is not supported".to_string());
        }

        let mut asset_path_to_allow: Option<std::path::PathBuf> = None;

        let (preview_type, text_content, text_truncated, directory_items) = if is_directory {
            let mut items = Vec::new();
            if let Ok(entries) = std::fs::read_dir(&canonical) {
                for entry in entries.flatten().take(500) {
                    if let Ok(meta) = entry.metadata() {
                        let name = entry.file_name().to_string_lossy().to_string();
                        let raw_entry_path = entry.path().to_string_lossy().to_string();
                        let path_str = raw_entry_path
                            .strip_prefix(r"\\?\")
                            .filter(|s| !s.starts_with("UNC\\"))
                            .unwrap_or(&raw_entry_path)
                            .to_string();
                        let is_dir = meta.is_dir();
                        let size = meta.len();
                        let extension = entry
                            .path()
                            .extension()
                            .and_then(|e| e.to_str())
                            .unwrap_or("")
                            .to_string();

                        items.push(DirectoryItem {
                            name,
                            path: path_str,
                            is_directory: is_dir,
                            size,
                            extension,
                        });
                    }
                }
                items.sort_by(|a, b| match (a.is_directory, b.is_directory) {
                    (true, false) => std::cmp::Ordering::Less,
                    (false, true) => std::cmp::Ordering::Greater,
                    _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
                });
            }
            ("directory".to_string(), None, false, Some(items))
        } else {
            let ext = canonical.extension().and_then(|e| e.to_str()).unwrap_or("");
            let preview_type = classify_extension(ext).to_string();
            if matches!(preview_type.as_str(), "image" | "audio" | "video" | "pdf") {
                asset_path_to_allow = Some(canonical.clone());
            }

            let (text_content, text_truncated) =
                if preview_type == "text" && file_size <= MAX_TEXT_READ {
                    match std::fs::File::open(&canonical) {
                        Ok(file) => {
                            let mut buf = Vec::with_capacity(TEXT_PREVIEW_BYTES + 1);
                            match file.take((TEXT_PREVIEW_BYTES + 1) as u64).read_to_end(&mut buf) {
                                Ok(_) => {
                                    let truncated = buf.len() > TEXT_PREVIEW_BYTES;
                                    let safe_len = if truncated {
                                        utf8_safe_prefix_len(&buf, TEXT_PREVIEW_BYTES)
                                    } else {
                                        buf.len()
                                    };
                                    (
                                        Some(String::from_utf8_lossy(&buf[..safe_len]).to_string()),
                                        truncated,
                                    )
                                }
                                Err(_) => (None, false),
                            }
                        }
                        Err(_) => (None, false),
                    }
                } else {
                    (None, false)
                };
            (preview_type, text_content, text_truncated, None)
        };

        Ok((
            FilePreviewData {
                preview_type,
                file_path: path_for_io,
                file_name,
                file_size,
                text_content,
                text_truncated,
                is_directory,
                directory_items,
            },
            asset_path_to_allow,
        ))
    })
    .await
    .map_err(|e| format!("Preview task failed: {}", e))??;

    if let Some(asset_path) = allow_asset_path {
        let _ = app.asset_protocol_scope().allow_file(&asset_path);
        // Also allow original string path form on Windows when `canonicalize` added `\\?\` prefix.
        let raw_path = Path::new(&trimmed);
        if raw_path != asset_path.as_path() {
            let _ = app.asset_protocol_scope().allow_file(raw_path);
        }
    }

    Ok(data)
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
}
