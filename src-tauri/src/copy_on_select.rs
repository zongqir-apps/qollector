use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// Marker placed in `KEYBDINPUT.dwExtraInfo` by Qollect's auto-paste (`Ctrl+V`)
/// so the copy-on-select keyboard hook ignores Qollect's own synthetic paste keys
/// while still aborting on any external/third-party injected keystrokes.
pub const QOLLECT_PASTE_EXTRA_INFO: usize = 0x514F_4C56; // "QOLV"

pub struct CopyOnSelectState {
    enabled: AtomicBool,
    double_click_enabled: AtomicBool,
    smart_replace_enabled: AtomicBool,
    key_fallback_enabled: AtomicBool,
    paused: Arc<AtomicBool>,
    app_lock: Arc<crate::core::app_lock::AppLockState>,
}

impl CopyOnSelectState {
    pub fn new(
        enabled: bool,
        double_click_enabled: bool,
        smart_replace_enabled: bool,
        key_fallback_enabled: bool,
        paused: Arc<AtomicBool>,
        app_lock: Arc<crate::core::app_lock::AppLockState>,
    ) -> Self {
        Self {
            enabled: AtomicBool::new(enabled),
            double_click_enabled: AtomicBool::new(double_click_enabled),
            smart_replace_enabled: AtomicBool::new(smart_replace_enabled),
            key_fallback_enabled: AtomicBool::new(key_fallback_enabled),
            paused,
            app_lock,
        }
    }

    /// True only when Copy-on-Select is enabled AND recording is neither paused nor locked.
    pub fn is_active(&self) -> bool {
        self.is_enabled() && !self.paused.load(Ordering::Relaxed) && !self.app_lock.is_locked()
    }

    pub fn update(
        &self,
        enabled: bool,
        double_click_enabled: bool,
        smart_replace_enabled: bool,
        key_fallback_enabled: bool,
    ) {
        self.enabled.store(enabled, Ordering::Relaxed);
        self.double_click_enabled
            .store(double_click_enabled, Ordering::Relaxed);
        self.smart_replace_enabled
            .store(smart_replace_enabled, Ordering::Relaxed);
        self.key_fallback_enabled
            .store(key_fallback_enabled, Ordering::Relaxed);

        #[cfg(target_os = "windows")]
        {
            windows_impl::sync_hook_lifecycle(enabled);
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }

    pub fn is_double_click_enabled(&self) -> bool {
        self.double_click_enabled.load(Ordering::Relaxed)
    }

    pub fn is_smart_replace_enabled(&self) -> bool {
        self.smart_replace_enabled.load(Ordering::Relaxed)
    }

    pub fn is_key_fallback_enabled(&self) -> bool {
        self.key_fallback_enabled.load(Ordering::Relaxed)
    }
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use super::*;
    use parking_lot::{Mutex, MutexGuard};
    use std::sync::atomic::AtomicU64;
    use std::sync::LazyLock;
    use std::time::{Duration, Instant};
    use uiautomation::patterns::{UITextEditPattern, UITextPattern, UIValuePattern};
    use uiautomation::types::{ControlType, Point, SupportedTextSelection};
    use uiautomation::{UIAutomation, UIElement};
    use windows::Win32::Foundation::{
        CloseHandle, GlobalFree, HANDLE, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT,
        RPC_E_CHANGED_MODE, WPARAM,
    };
    use windows::Win32::Graphics::Gdi::{
        ClientToScreen, GetDC, GetDeviceCaps, ReleaseDC, LOGPIXELSX,
    };
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardSequenceNumber, IsClipboardFormatAvailable,
        OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Threading::{
        GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, GetDoubleClickTime, MapVirtualKeyW, SendInput, INPUT, INPUT_0,
        INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC, VIRTUAL_KEY, VK_CONTROL,
        VK_LBUTTON, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN, VK_MBUTTON, VK_MENU, VK_RBUTTON,
        VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetAncestor, GetClassNameW, GetClientRect,
        GetCursorInfo, GetForegroundWindow, GetGUIThreadInfo, GetMessageW, GetSystemMetrics,
        GetWindowRect, GetWindowThreadProcessId, LoadCursorW, PeekMessageW, PostThreadMessageW,
        SendMessageTimeoutW, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx,
        WindowFromPoint, CURSORINFO, GA_ROOT, GUITHREADINFO, GUI_INMENUMODE, GUI_INMOVESIZE,
        GUI_POPUPMENUMODE, GUI_SYSTEMMENUMODE, HHOOK, IDC_APPSTARTING, IDC_IBEAM, IDC_NO,
        IDC_SIZEALL, IDC_SIZENESW, IDC_SIZENS, IDC_SIZENWSE, IDC_SIZEWE, IDC_WAIT,
        KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, PM_NOREMOVE, SMTO_ABORTIFHUNG, SM_CXDOUBLECLK,
        SM_CYDOUBLECLK, SM_REMOTESESSION, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_COPY, WM_KEYDOWN,
        WM_KEYUP, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MOUSEWHEEL, WM_QUIT,
        WM_RBUTTONDOWN, WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    /// Unique marker tag placed in KEYBDINPUT.dwExtraInfo so our own hooks can
    /// reliably distinguish synthetic Ctrl+C keys emitted by Qollect from all other input.
    const QOLLECT_INJECTED_EXTRA_INFO: usize = 0x514F_4C43; // "QOLC"

    /// Win32 edit & Scintilla messages used for zero-keystroke selection probing.
    const EM_GETSEL: u32 = 0x00B0;
    const SCI_GETSELECTIONEMPTY: u32 = 2650;

    /// Upper bound for direct UIA text read to avoid stalling on multi-megabyte documents.
    const MAX_UIA_SELECTION_CHARS: i32 = 500_000;

    /// Maximum UIA ancestor climb depth to reach Document/Edit containers in deep Web/Electron DOMs.
    const MAX_UIA_ANCESTOR_DEPTH: usize = 16;

    /// DPI-normalized logical gesture thresholds tuned to eliminate accidental input-click triggers.
    const DRAG_MIN_LOGICAL_DIST: f32 = 18.0;
    const DRAG_NON_IBEAM_MIN_LOGICAL_DX: f32 = 24.0;
    const DRAG_NON_IBEAM_MIN_LOGICAL_DIST: f32 = 32.0;
    const DRAG_MIN_HOLD_MS: u128 = 85;
    const DRAG_MAX_HOLD_MS: u128 = 15_000;
    const DOUBLE_CLICK_MAX_HOLD_MS: u128 = 250;
    const DOUBLE_CLICK_MAX_LOGICAL_DRIFT: f32 = 6.0;
    const TRIGGER_DEBOUNCE_MS: u128 = 220;
    const DOUBLE_CLICK_COOLDOWN_MS: u128 = 450;
    const TYPING_QUIET_WINDOW_MS: u128 = 350;
    const SELECTION_SETTLE_DELAY_MS: u64 = 100;
    const LAZY_UIA_RETRY_DELAY_MS: u64 = 55;

    const EXCLUDED_PROCESS_NAMES: &[&str] = &[
        // Windows Console, Terminals & SSH clients (already support copy or interpret Ctrl+C as SIGINT)
        "windowsterminal.exe",
        "cmd.exe",
        "powershell.exe",
        "pwsh.exe",
        "mintty.exe",
        "alacritty.exe",
        "wezterm-gui.exe",
        "conhost.exe",
        "putty.exe",
        "superputty.exe",
        "kitty.exe",
        "mobaxterm.exe",
        "xshell.exe",
        "securecrt.exe",
        "tabby.exe",
        "warp.exe",
        "hyper.exe",
        "terminus.exe",
        "termius.exe",
        "finalshell.exe",
        "electerm.exe",
        "windterm.exe",
        "conemu.exe",
        "conemu64.exe",
        "cmder.exe",
        "git-bash.exe",
        "bash.exe",
        "wsl.exe",
        "mremoteng.exe",
        "royalts.exe",
        "rio.exe",
        "ghostty.exe",
        // Remote desktop, Cloud VDI & virtualization tools (modifier desync causes stray 'c')
        "mstsc.exe",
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
        "vmware.exe",
        "vmware-vmx.exe",
        "vmware-view.exe",
        "omnissa-view.exe",
        "virtualboxvm.exe",
        "vmconnect.exe",
        "qemu-system-x86_64.exe",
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
        // Password managers & secret vaults (never auto-copy or bypass sensitive-format flags)
        "1password.exe",
        "bitwarden.exe",
        "keepass.exe",
        "keepassxc.exe",
        "lastpass.exe",
        "dashlane.exe",
        "enpass.exe",
        "roboform.exe",
        "nordpass.exe",
        "protonpass.exe",
    ];

    /// Chromium / Electron / modern apps that lazily initialize their UIA accessibility tree
    /// upon receiving the first UIA query (WM_GETOBJECT). One short retry unlocks zero-keystroke reads.
    const LAZY_UIA_PROCESS_NAMES: &[&str] = &[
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
        "notion.exe",
        "obsidian.exe",
        "feishu.exe",
        "lark.exe",
        "dingtalk.exe",
        "wxwork.exe",
        "slack.exe",
        "discord.exe",
        "teams.exe",
        "ms-teams.exe",
        "electron.exe",
    ];

    static COPY_ON_SELECT_STATE: LazyLock<Mutex<Option<Arc<CopyOnSelectState>>>> =
        LazyLock::new(|| Mutex::new(None));

    /// Monotonic counter bumped on ANY non-Qollect keyboard event (down OR up) or mouse action.
    /// Any pending copy task compares its captured generation against this counter and aborts
    /// immediately if the user started typing, released a modifier, or clicked again.
    static INPUT_GENERATION: AtomicU64 = AtomicU64::new(0);

    /// Monotonic counter bumped only on non-modifier keydowns (actual typing), so pressing
    /// Ctrl right after selecting text (to hit Ctrl+V) does not disarm Smart Replace.
    static TYPING_GENERATION: AtomicU64 = AtomicU64::new(0);

    /// Global lock serializing ALL synthetic keyboard injection in Qollect (`Ctrl+C` and `Ctrl+V`)
    /// so two chords can never interleave and drop `VK_LCONTROL` mid-sequence.
    static SYNTHETIC_INPUT_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

    struct TypingTracker {
        last_keyboard_activity: Instant,
    }

    static TYPING_TRACKER: LazyLock<Mutex<TypingTracker>> = LazyLock::new(|| {
        let past = Instant::now()
            .checked_sub(Duration::from_secs(10))
            .unwrap_or_else(Instant::now);
        Mutex::new(TypingTracker {
            last_keyboard_activity: past,
        })
    });

    struct SystemCursors {
        ibeam: isize,
        excluded: [isize; 8],
    }

    static SYSTEM_CURSORS: LazyLock<SystemCursors> = LazyLock::new(|| unsafe {
        let load = |id| {
            LoadCursorW(HINSTANCE::default(), id)
                .map(|c| c.0 as isize)
                .unwrap_or(0)
        };
        SystemCursors {
            ibeam: load(IDC_IBEAM),
            excluded: [
                load(IDC_SIZEALL),
                load(IDC_SIZENS),
                load(IDC_SIZEWE),
                load(IDC_SIZENWSE),
                load(IDC_SIZENESW),
                load(IDC_NO),
                load(IDC_WAIT),
                load(IDC_APPSTARTING),
            ],
        }
    });

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum TriggerKind {
        Drag,
        DoubleClick,
    }

    struct MouseClickState {
        down_valid: bool,
        down_pt: (i32, i32),
        down_time: Instant,
        down_hwnd: isize,
        down_win_rect: Option<RECT>,
        down_cursor: isize,
        down_in_client: bool,
        down_generation: u64,
        last_clean_click_pt: (i32, i32),
        last_clean_click_time: Instant,
        last_clean_click_hwnd: isize,
        last_trigger_time: Instant,
        last_double_click_trigger_time: Instant,
    }

    static CLICK_TRACKER: LazyLock<Mutex<MouseClickState>> = LazyLock::new(|| {
        let past = Instant::now()
            .checked_sub(Duration::from_secs(10))
            .unwrap_or_else(Instant::now);
        Mutex::new(MouseClickState {
            down_valid: false,
            down_pt: (0, 0),
            down_time: past,
            down_hwnd: 0,
            down_win_rect: None,
            down_cursor: 0,
            down_in_client: false,
            down_generation: 0,
            last_clean_click_pt: (0, 0),
            last_clean_click_time: past,
            last_clean_click_hwnd: 0,
            last_trigger_time: past,
            last_double_click_trigger_time: past,
        })
    });

    struct ReplaceTracker {
        armed: bool,
        target_hwnd: isize,
        preserved_text: Option<String>,
        trigger_time: Instant,
    }

    static REPLACE_TRACKER: LazyLock<Mutex<ReplaceTracker>> = LazyLock::new(|| {
        Mutex::new(ReplaceTracker {
            armed: false,
            target_hwnd: 0,
            preserved_text: None,
            trigger_time: Instant::now(),
        })
    });

    struct CopyRequest {
        target_hwnd: isize,
        down_pt: (i32, i32),
        up_pt: (i32, i32),
        dpi_scale: f32,
        kind: TriggerKind,
        both_ibeam: bool,
        expected_gen: u64,
        is_smart_replace: bool,
        allow_key_fallback: bool,
    }

    enum NativeFocusState {
        /// Window is currently moving/resizing or in a menu -> must abort.
        BusyAbort,
        /// Native Edit/RichEdit/Scintilla with confirmed empty selection -> must abort.
        NativeEmptyAbort,
        /// Native Edit/RichEdit/Scintilla ready for zero-keystroke WM_COPY.
        NativeCopyable(HWND),
        /// Modern/custom window (Chromium, Electron, Office, Qt, etc.).
        NonNative {
            focused_hwnd: HWND,
            has_active_caret: bool,
        },
    }

    enum TextPatternCheck {
        Selected(String),
        ConfirmedEmpty,
        Unsupported,
    }

    enum UiaProbeOutcome {
        /// Retrieved selected text directly via UI Automation (0 simulated keystrokes).
        SelectedText(String),
        /// Confirmed non-text chrome, password box, or empty selection -> hard abort (no retry, no Ctrl+C).
        AbortHard,
        /// Editable input context detected with no UIA selection yet -> NEVER allow Ctrl+C fallback,
        /// though a single zero-keystroke lazy-UIA retry is still safe.
        EditableNoSelection,
        /// UIA did not expose a text bridge on an apparently non-editable surface.
        Unavailable,
    }

    enum CopyOutcome {
        Aborted,
        CopiedDirectly(String),
        TriggeredViaMessageOrKey,
    }

    struct ComGuard {
        should_uninit: bool,
    }

    impl ComGuard {
        fn init_multithreaded() -> Option<Self> {
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            if hr.is_ok() {
                Some(Self {
                    should_uninit: true,
                })
            } else if hr == RPC_E_CHANGED_MODE {
                Some(Self {
                    should_uninit: false,
                })
            } else {
                None
            }
        }
    }

    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    pub fn cancel_pending_copy() {
        INPUT_GENERATION.fetch_add(1, Ordering::SeqCst);
    }

    pub fn lock_synthetic_input() -> MutexGuard<'static, ()> {
        SYNTHETIC_INPUT_LOCK.lock()
    }

    #[inline]
    fn is_vk_down(vk: VIRTUAL_KEY) -> bool {
        unsafe { (GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000) != 0 }
    }

    #[inline]
    fn any_modifier_down() -> bool {
        is_vk_down(VK_CONTROL)
            || is_vk_down(VK_LCONTROL)
            || is_vk_down(VK_RCONTROL)
            || is_vk_down(VK_MENU)
            || is_vk_down(VK_LMENU)
            || is_vk_down(VK_RMENU)
            || is_vk_down(VK_SHIFT)
            || is_vk_down(VK_LSHIFT)
            || is_vk_down(VK_RSHIFT)
            || is_vk_down(VK_LWIN)
            || is_vk_down(VK_RWIN)
    }

    #[inline]
    fn any_mouse_button_down() -> bool {
        is_vk_down(VK_LBUTTON) || is_vk_down(VK_RBUTTON) || is_vk_down(VK_MBUTTON)
    }

    #[inline]
    fn is_non_lctrl_modifier_down() -> bool {
        is_vk_down(VK_RCONTROL)
            || is_vk_down(VK_MENU)
            || is_vk_down(VK_LMENU)
            || is_vk_down(VK_RMENU)
            || is_vk_down(VK_SHIFT)
            || is_vk_down(VK_LSHIFT)
            || is_vk_down(VK_RSHIFT)
            || is_vk_down(VK_LWIN)
            || is_vk_down(VK_RWIN)
    }

    #[inline]
    fn is_remote_session() -> bool {
        unsafe { GetSystemMetrics(SM_REMOTESESSION) != 0 }
    }

    #[inline]
    fn system_dpi_scale() -> f32 {
        unsafe {
            let hdc = GetDC(None);
            if hdc.is_invalid() {
                return 1.0;
            }
            let dpi = GetDeviceCaps(hdc, LOGPIXELSX);
            let _ = ReleaseDC(None, hdc);
            if dpi > 0 {
                (dpi as f32 / 96.0).clamp(1.0, 4.0)
            } else {
                1.0
            }
        }
    }

    #[inline]
    fn current_cursor_handle() -> isize {
        unsafe {
            let mut ci = CURSORINFO {
                cbSize: std::mem::size_of::<CURSORINFO>() as u32,
                ..Default::default()
            };
            if GetCursorInfo(&mut ci).is_ok() {
                ci.hCursor.0 as isize
            } else {
                0
            }
        }
    }

    #[inline]
    fn is_excluded_cursor(handle: isize) -> bool {
        if handle == 0 {
            return false;
        }
        SYSTEM_CURSORS
            .excluded
            .iter()
            .any(|&ex| ex != 0 && ex == handle)
    }

    #[inline]
    fn is_ibeam_cursor(handle: isize) -> bool {
        handle != 0 && SYSTEM_CURSORS.ibeam != 0 && handle == SYSTEM_CURSORS.ibeam
    }

    fn get_window_rect(hwnd: HWND) -> Option<RECT> {
        unsafe {
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_ok() {
                Some(rect)
            } else {
                None
            }
        }
    }

    fn is_point_in_client_area(hwnd: HWND, pt: (i32, i32)) -> bool {
        unsafe {
            let mut client = RECT::default();
            if GetClientRect(hwnd, &mut client).is_err() {
                return false;
            }
            let mut top_left = POINT {
                x: client.left,
                y: client.top,
            };
            let mut bottom_right = POINT {
                x: client.right,
                y: client.bottom,
            };
            if !ClientToScreen(hwnd, &mut top_left).as_bool()
                || !ClientToScreen(hwnd, &mut bottom_right).as_bool()
            {
                return false;
            }
            pt.0 >= top_left.x
                && pt.0 < bottom_right.x
                && pt.1 >= top_left.y
                && pt.1 < bottom_right.y
        }
    }

    fn rects_equal(a: Option<RECT>, b: Option<RECT>) -> bool {
        match (a, b) {
            (Some(r1), Some(r2)) => {
                r1.left == r2.left
                    && r1.top == r2.top
                    && r1.right == r2.right
                    && r1.bottom == r2.bottom
            }
            _ => false,
        }
    }

    fn get_process_exe_name(process_id: u32) -> Option<String> {
        use windows::core::PWSTR;

        unsafe {
            // Use PROCESS_QUERY_LIMITED_INFORMATION (not PROCESS_VM_READ) so elevated
            // terminals/processes can still be identified and matched against the blacklist.
            let handle =
                OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process_id).ok()?;

            let mut cap = 512usize;
            let full_path = loop {
                let mut name = vec![0u16; cap];
                let mut size = name.len() as u32;
                let pwstr = PWSTR(name.as_mut_ptr());

                match QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, pwstr, &mut size) {
                    Ok(_) => break Some(String::from_utf16_lossy(&name[..size as usize])),
                    Err(err)
                        if err.code()
                            == windows::Win32::Foundation::ERROR_INSUFFICIENT_BUFFER.to_hresult()
                            && cap < 32_768 =>
                    {
                        cap *= 2;
                    }
                    Err(_) => break None,
                }
            };
            let _ = CloseHandle(handle);

            full_path.map(|full_path| {
                full_path
                    .rsplit(['\\', '/'])
                    .next()
                    .unwrap_or(&full_path)
                    .to_lowercase()
            })
        }
    }

    fn get_foreground_process_name(hwnd: HWND) -> Option<String> {
        unsafe {
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 || pid == std::process::id() {
                return None;
            }
            get_process_exe_name(pid)
        }
    }

    fn is_lazy_uia_process(exe_name: Option<&str>) -> bool {
        match exe_name {
            Some(name) => LAZY_UIA_PROCESS_NAMES.iter().any(|&item| item == name),
            None => false,
        }
    }

    /// Fast, non-blocking check safe to run inside WH_MOUSE_LL without cross-process OpenProcess.
    fn is_fast_excluded_in_hook() -> bool {
        unsafe {
            if any_modifier_down() || is_vk_down(VK_RBUTTON) || is_vk_down(VK_MBUTTON) {
                return true;
            }
            let hwnd = GetForegroundWindow();
            if hwnd.is_invalid() {
                return true;
            }
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            pid == 0 || pid == std::process::id()
        }
    }

    fn is_excluded_context() -> bool {
        unsafe {
            // 1. Exclude if ANY modifier key (Ctrl/Alt/Shift/Win) or mouse button is physically held.
            if any_modifier_down() || any_mouse_button_down() {
                return true;
            }

            // 2. Check foreground window
            let hwnd = GetForegroundWindow();
            if hwnd.is_invalid() {
                return true;
            }

            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 || pid == std::process::id() {
                return true;
            }

            // 3. Check excluded process blacklist (terminals, remote desktops, cloud VDI, VMs).
            // If OpenProcess fails (e.g. protected/elevated process), conservatively exclude.
            match get_process_exe_name(pid) {
                Some(exe_name) => {
                    if EXCLUDED_PROCESS_NAMES.iter().any(|&item| item == exe_name) {
                        return true;
                    }
                }
                None => return true,
            }

            false
        }
    }

    /// Single-attempt, non-blocking Win32 clipboard write safe to invoke from WH_KEYBOARD_LL
    /// without ever stalling past Windows' LowLevelHooksTimeout (~300ms).
    fn try_set_clipboard_text_nonblocking(text: &str) -> bool {
        const CF_UNICODETEXT: u32 = 13;

        unsafe {
            if OpenClipboard(None).is_err() {
                return false;
            }

            let mut success = false;
            if EmptyClipboard().is_ok() {
                let wide: Vec<u16> = text.encode_utf16().chain(Some(0)).collect();
                let byte_len = wide.len() * std::mem::size_of::<u16>();
                if let Ok(hmem) = GlobalAlloc(GMEM_MOVEABLE, byte_len) {
                    let ptr = GlobalLock(hmem);
                    if !ptr.is_null() {
                        std::ptr::copy_nonoverlapping(
                            wide.as_ptr() as *const u8,
                            ptr as *mut u8,
                            byte_len,
                        );
                        let _ = GlobalUnlock(hmem);
                        let handle = HANDLE(hmem.0 as isize as *mut _);
                        if SetClipboardData(CF_UNICODETEXT, handle).is_ok() {
                            success = true;
                        } else {
                            let _ = GlobalFree(hmem);
                        }
                    } else {
                        let _ = GlobalFree(hmem);
                    }
                }
            }

            // Mark restore sequence BEFORE CloseClipboard() so WM_CLIPBOARDUPDATE fired on close
            // cannot race ahead of SMART_REPLACE_SKIP_SEQUENCE and recapture the restored text.
            if success {
                let seq = GetClipboardSequenceNumber();
                crate::platform::windows::windows::mark_smart_replace_restore_sequence(seq);
            }
            let _ = CloseClipboard();
            success
        }
    }

    fn query_gui_focus_and_caret(target_hwnd: HWND) -> (bool, HWND, bool) {
        unsafe {
            let target_tid = GetWindowThreadProcessId(target_hwnd, None);
            let mut focused_hwnd = target_hwnd;
            let mut has_active_caret = false;

            if target_tid != 0 {
                let mut gui = GUITHREADINFO {
                    cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
                    ..Default::default()
                };
                if GetGUIThreadInfo(target_tid, &mut gui).is_ok() {
                    if gui.flags.contains(GUI_INMOVESIZE)
                        || gui.flags.contains(GUI_INMENUMODE)
                        || gui.flags.contains(GUI_POPUPMENUMODE)
                        || gui.flags.contains(GUI_SYSTEMMENUMODE)
                    {
                        return (true, focused_hwnd, true);
                    }
                    if !gui.hwndFocus.is_invalid() {
                        focused_hwnd = gui.hwndFocus;
                    }
                    if !gui.hwndCaret.is_invalid() {
                        has_active_caret = true;
                    }
                }
            }

            (false, focused_hwnd, has_active_caret)
        }
    }

    /// Inspects the foreground window's GUI thread state WITHOUT calling AttachThreadInput,
    /// avoiding any corruption or reset of the target thread's keyboard modifier state.
    fn inspect_native_focus(target_hwnd: HWND) -> NativeFocusState {
        unsafe {
            let (busy, focused_hwnd, mut has_active_caret) = query_gui_focus_and_caret(target_hwnd);
            if busy {
                return NativeFocusState::BusyAbort;
            }

            let mut class_name = [0u16; 64];
            let len = GetClassNameW(focused_hwnd, &mut class_name);
            let class_lower = if len > 0 {
                String::from_utf16_lossy(&class_name[..len as usize]).to_lowercase()
            } else {
                String::new()
            };

            if class_lower == "edit" || class_lower.contains("richedit") {
                // Passing (0, 0) safely returns MAKELONG(start, end) without cross-process pointers.
                let mut result: usize = 0;
                let ok = SendMessageTimeoutW(
                    focused_hwnd,
                    EM_GETSEL,
                    WPARAM(0),
                    LPARAM(0),
                    SMTO_ABORTIFHUNG,
                    50,
                    Some(&mut result),
                );
                if ok.0 != 0 {
                    let start = result & 0xFFFF;
                    let end = (result >> 16) & 0xFFFF;
                    if start == end && start < 0xFFFF {
                        return NativeFocusState::NativeEmptyAbort;
                    }
                }
                return NativeFocusState::NativeCopyable(focused_hwnd);
            }

            if class_lower.contains("scintilla") {
                let mut empty: usize = 0;
                let ok = SendMessageTimeoutW(
                    focused_hwnd,
                    SCI_GETSELECTIONEMPTY,
                    WPARAM(0),
                    LPARAM(0),
                    SMTO_ABORTIFHUNG,
                    50,
                    Some(&mut empty),
                );
                if ok.0 != 0 && empty != 0 {
                    return NativeFocusState::NativeEmptyAbort;
                }
                return NativeFocusState::NativeCopyable(focused_hwnd);
            }

            if class_lower == "combobox" || class_lower.contains("combobox") {
                has_active_caret = true;
            }

            NativeFocusState::NonNative {
                focused_hwnd,
                has_active_caret,
            }
        }
    }

    fn is_non_text_chrome(ct: ControlType) -> bool {
        matches!(
            ct,
            ControlType::ScrollBar
                | ControlType::Thumb
                | ControlType::TitleBar
                | ControlType::Slider
                | ControlType::Spinner
                | ControlType::ProgressBar
                | ControlType::MenuBar
                | ControlType::Menu
                | ControlType::MenuItem
                | ControlType::Tab
                | ControlType::TabItem
                | ControlType::Header
                | ControlType::HeaderItem
                | ControlType::Separator
                | ControlType::CheckBox
                | ControlType::RadioButton
                | ControlType::SplitButton
                | ControlType::ToolBar
                | ControlType::StatusBar
                | ControlType::AppBar
        )
    }

    fn same_uia_element(a: &UIElement, b: &UIElement) -> bool {
        match (a.get_runtime_id(), b.get_runtime_id()) {
            (Ok(id_a), Ok(id_b)) => !id_a.is_empty() && id_a == id_b,
            _ => false,
        }
    }

    fn collect_ancestor_chain(
        automation: &UIAutomation,
        start: UIElement,
        max_depth: usize,
    ) -> Vec<UIElement> {
        let mut chain = Vec::with_capacity(max_depth + 1);
        chain.push(start);
        if let Ok(walker) = automation.get_control_view_walker() {
            for _ in 0..max_depth {
                let next_parent = chain.last().and_then(|e| walker.get_parent(e).ok());
                let Some(parent) = next_parent else {
                    break;
                };
                if matches!(parent.get_control_type(), Ok(ControlType::Window)) {
                    break;
                }
                if chain.iter().any(|existing| same_uia_element(existing, &parent)) {
                    break;
                }
                chain.push(parent);
            }
        }
        chain
    }

    fn is_editable_uia_element(elem: &UIElement) -> bool {
        if let Ok(ct) = elem.get_control_type() {
            if matches!(ct, ControlType::Edit | ControlType::ComboBox) {
                return true;
            }
            // Editable rich-text / chat input surfaces (e.g. contenteditable) often report as
            // keyboard-focusable Document controls holding focus.
            if ct == ControlType::Document
                && elem.has_keyboard_focus().unwrap_or(false)
                && elem.is_keyboard_focusable().unwrap_or(false)
            {
                return true;
            }
        }

        if elem.get_pattern::<UITextEditPattern>().is_ok() {
            return true;
        }

        if let Ok(val_pat) = elem.get_pattern::<UIValuePattern>() {
            if matches!(val_pat.is_readonly(), Ok(false)) {
                return true;
            }
        }

        false
    }

    fn is_confirmed_empty_editable_value(elem: &UIElement) -> bool {
        if let Ok(val_pat) = elem.get_pattern::<UIValuePattern>() {
            if matches!(val_pat.is_readonly(), Ok(false)) {
                if let Ok(value) = val_pat.get_value() {
                    if value.is_empty() {
                        return true;
                    }
                }
            }
        }
        false
    }

    fn try_read_text_pattern(elem: &UIElement) -> TextPatternCheck {
        let Ok(pattern) = elem.get_pattern::<UITextPattern>() else {
            return TextPatternCheck::Unsupported;
        };

        if let Ok(SupportedTextSelection::None) = pattern.get_supported_text_selection() {
            return TextPatternCheck::Unsupported;
        }

        let Ok(ranges) = pattern.get_selection() else {
            return TextPatternCheck::Unsupported;
        };

        let mut combined = String::new();
        for range in ranges {
            if let Ok(chunk) = range.get_text(MAX_UIA_SELECTION_CHARS) {
                if !chunk.is_empty() {
                    combined.push_str(&chunk);
                }
            }
        }

        // Ignore object replacement placeholders (\u{FFFC}) with no real text.
        let has_real_text = combined.chars().any(|c| c != '\u{FFFC}');
        if has_real_text && !combined.is_empty() {
            // If selection hit the safety truncation cap, let fallback handle full copy.
            if combined.chars().count() as i32 >= MAX_UIA_SELECTION_CHARS {
                return TextPatternCheck::Unsupported;
            }
            return TextPatternCheck::Selected(combined);
        }

        // Selection is empty. Verify that this element's UIA text bridge is genuinely alive
        // (not a stub returning empty strings) before trusting "empty selection" as authoritative.
        if let Ok(doc_head) = pattern
            .get_document_range()
            .and_then(|doc| doc.get_text(1))
        {
            if !doc_head.is_empty() {
                return TextPatternCheck::ConfirmedEmpty;
            }
            if matches!(
                elem.get_control_type(),
                Ok(ControlType::Edit | ControlType::Document | ControlType::ComboBox)
            ) {
                // Live UIA text/edit/document control with an empty document cannot have a selection.
                return TextPatternCheck::ConfirmedEmpty;
            }
        }

        TextPatternCheck::Unsupported
    }

    fn probe_uia_selection(
        down_pt: (i32, i32),
        up_pt: (i32, i32),
        kind: TriggerKind,
    ) -> UiaProbeOutcome {
        let Some(_com_guard) = ComGuard::init_multithreaded() else {
            return UiaProbeOutcome::Unavailable;
        };

        let Ok(automation) = UIAutomation::new_direct() else {
            return UiaProbeOutcome::Unavailable;
        };

        let hit_up = automation
            .element_from_point(Point::new(up_pt.0, up_pt.1))
            .ok();
        let hit_down = if down_pt == up_pt {
            None
        } else {
            automation
                .element_from_point(Point::new(down_pt.0, down_pt.1))
                .ok()
        };
        let focused = automation.get_focused_element().ok();

        // 1. Never copy from password fields.
        for elem in [&focused, &hit_up, &hit_down].into_iter().flatten() {
            if elem.is_password().unwrap_or(false) {
                return UiaProbeOutcome::AbortHard;
            }
        }

        // 2. Reject non-text UI chrome (scrollbars, thumbs, titlebars, sliders, tabs, menus, etc.).
        let up_ct = hit_up.as_ref().and_then(|e| e.get_control_type().ok());
        let down_ct = hit_down.as_ref().and_then(|e| e.get_control_type().ok());

        if up_ct.is_some_and(is_non_text_chrome) || down_ct.is_some_and(is_non_text_chrome) {
            return UiaProbeOutcome::AbortHard;
        }
        if up_ct == Some(ControlType::Button)
            && (down_ct == Some(ControlType::Button) || down_pt == up_pt)
        {
            return UiaProbeOutcome::AbortHard;
        }
        if kind == TriggerKind::DoubleClick
            && matches!(
                up_ct,
                Some(ControlType::Image | ControlType::TreeItem | ControlType::Window)
            )
        {
            return UiaProbeOutcome::AbortHard;
        }

        // 3. Build ancestor chains (up to 16 levels) for hit_up, focused, and hit_down.
        // Modern Web/Electron DOM trees frequently nest >4 levels above leaf Text nodes,
        // and drag-release often lands slightly outside the text element where drag started.
        let hit_up_chain = hit_up
            .map(|e| collect_ancestor_chain(&automation, e, MAX_UIA_ANCESTOR_DEPTH))
            .unwrap_or_default();
        let focused_chain = focused
            .map(|e| collect_ancestor_chain(&automation, e, MAX_UIA_ANCESTOR_DEPTH))
            .unwrap_or_default();
        let hit_down_chain = hit_down
            .map(|e| collect_ancestor_chain(&automation, e, MAX_UIA_ANCESTOR_DEPTH))
            .unwrap_or_default();

        for elem in hit_up_chain
            .iter()
            .chain(focused_chain.iter())
            .chain(hit_down_chain.iter())
        {
            if elem.is_password().unwrap_or(false) {
                return UiaProbeOutcome::AbortHard;
            }
        }

        let mut checked: Vec<&UIElement> = Vec::with_capacity(
            hit_up_chain.len() + focused_chain.len() + hit_down_chain.len(),
        );
        let mut hit_confirmed_empty = false;
        let mut focused_confirmed_empty = false;
        let mut editable_context_detected = false;

        for (idx, elem) in hit_up_chain.iter().enumerate() {
            if !editable_context_detected && is_editable_uia_element(elem) {
                editable_context_detected = true;
            }
            if !hit_confirmed_empty && idx < 6 && is_confirmed_empty_editable_value(elem) {
                hit_confirmed_empty = true;
            }
            checked.push(elem);
            match try_read_text_pattern(elem) {
                TextPatternCheck::Selected(text) => {
                    return UiaProbeOutcome::SelectedText(text);
                }
                TextPatternCheck::ConfirmedEmpty => {
                    hit_confirmed_empty = true;
                }
                TextPatternCheck::Unsupported => {}
            }
        }

        for (idx, elem) in focused_chain.iter().enumerate() {
            if !editable_context_detected && is_editable_uia_element(elem) {
                editable_context_detected = true;
            }
            if !focused_confirmed_empty && idx < 6 && is_confirmed_empty_editable_value(elem) {
                focused_confirmed_empty = true;
            }
            if checked.iter().any(|seen| same_uia_element(seen, elem)) {
                continue;
            }
            checked.push(elem);
            match try_read_text_pattern(elem) {
                TextPatternCheck::Selected(text) => {
                    return UiaProbeOutcome::SelectedText(text);
                }
                TextPatternCheck::ConfirmedEmpty => {
                    focused_confirmed_empty = true;
                }
                TextPatternCheck::Unsupported => {}
            }
        }

        for elem in &hit_down_chain {
            if !editable_context_detected && is_editable_uia_element(elem) {
                editable_context_detected = true;
            }
            if checked.iter().any(|seen| same_uia_element(seen, elem)) {
                continue;
            }
            checked.push(elem);
            match try_read_text_pattern(elem) {
                TextPatternCheck::Selected(text) => {
                    return UiaProbeOutcome::SelectedText(text);
                }
                TextPatternCheck::ConfirmedEmpty => {
                    hit_confirmed_empty = true;
                }
                TextPatternCheck::Unsupported => {}
            }
        }

        // 4. Hard fuse: never allow synthetic Ctrl+C fallback if either the hit region OR the
        // keyboard-focused control confirmed an empty selection, OR if we are inside/focused on
        // an editable input field where a desynced Ctrl+C would inject a stray 'c'.
        if hit_confirmed_empty || focused_confirmed_empty {
            return UiaProbeOutcome::AbortHard;
        }
        if editable_context_detected {
            return UiaProbeOutcome::EditableNoSelection;
        }

        UiaProbeOutcome::Unavailable
    }

    fn key_input(vk: u16, scan: u16, key_up: bool) -> INPUT {
        let flags = if key_up {
            KEYEVENTF_KEYUP
        } else {
            Default::default()
        };

        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(vk),
                    wScan: scan,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: QOLLECT_INJECTED_EXTRA_INFO,
                },
            },
        }
    }

    fn send_key_batch(inputs: &[INPUT]) -> bool {
        let sent = unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
        sent as usize == inputs.len()
    }

    /// RAII guard guaranteeing VK_LCONTROL is always released even on early abort.
    struct LeftCtrlGuard {
        scan: u16,
        active: bool,
    }

    impl Drop for LeftCtrlGuard {
        fn drop(&mut self) {
            if self.active {
                let _ = send_key_batch(&[key_input(VK_LCONTROL.0, self.scan, true)]);
                self.active = false;
            }
        }
    }

    /// Emits a verified, serialized Left-Ctrl + C chord (only reachable when the user
    /// explicitly enables legacy fallback AND every editable-input fuse passed):
    /// 1. Presses concrete VK_LCONTROL and waits 15ms for OS/TSF state registration.
    /// 2. Re-verifies VK_LCONTROL is held, foreground & child focus HWND are unchanged,
    ///    no text caret appeared, no user input arrived, and no other modifier/mouse is held.
    /// 3. Emits C-Down + C-Up atomically in a single SendInput call.
    /// 4. Keeps VK_LCONTROL held until clipboard sequence advances (up to 120ms) or aborts
    ///    immediately if user input or focus change arrives, preventing async/IME readers
    ///    on busy UI threads from observing Ctrl=up when translating WM_KEYDOWN('C').
    fn send_safe_ctrl_c(
        expected_gen: u64,
        target_hwnd: HWND,
        initial_focused_hwnd: HWND,
    ) -> bool {
        const VK_C_KEY: u16 = 0x43;
        const FALLBACK_SCAN_LCTRL: u16 = 0x1D;
        const FALLBACK_SCAN_C: u16 = 0x2E;

        let scan_ctrl = unsafe {
            let mapped = MapVirtualKeyW(VK_LCONTROL.0 as u32, MAPVK_VK_TO_VSC) as u16;
            if mapped != 0 {
                mapped
            } else {
                FALLBACK_SCAN_LCTRL
            }
        };
        let scan_c = unsafe {
            let mapped = MapVirtualKeyW(VK_C_KEY as u32, MAPVK_VK_TO_VSC) as u16;
            if mapped != 0 {
                mapped
            } else {
                FALLBACK_SCAN_C
            }
        };

        let seq_before = unsafe { GetClipboardSequenceNumber() };

        if !send_key_batch(&[key_input(VK_LCONTROL.0, scan_ctrl, false)]) {
            return false;
        }
        let ctrl_guard = LeftCtrlGuard {
            scan: scan_ctrl,
            active: true,
        };

        // Allow OS input queue, TSF/IME, and target message pump to register Ctrl-Down.
        std::thread::sleep(Duration::from_millis(15));

        // Final pre-C verification: abort immediately (releasing Ctrl) if anything shifted.
        let ctrl_is_down = is_vk_down(VK_LCONTROL) || is_vk_down(VK_CONTROL);
        let fg_matches = unsafe { GetForegroundWindow() == target_hwnd };
        let gen_matches = INPUT_GENERATION.load(Ordering::SeqCst) == expected_gen;
        let (busy, cur_focused_hwnd, has_caret) = query_gui_focus_and_caret(target_hwnd);

        if !ctrl_is_down
            || !fg_matches
            || !gen_matches
            || busy
            || has_caret
            || cur_focused_hwnd != initial_focused_hwnd
            || is_non_lctrl_modifier_down()
            || any_mouse_button_down()
        {
            // Dropping ctrl_guard releases VK_LCONTROL cleanly without ever emitting 'C'.
            return false;
        }

        // Send C-Down and C-Up atomically so nothing can interleave between press and release.
        let c_chord = [
            key_input(VK_C_KEY, scan_c, false),
            key_input(VK_C_KEY, scan_c, true),
        ];
        if !send_key_batch(&c_chord) {
            return false;
        }

        // Hold VK_LCONTROL until the target app commits the copy to the clipboard (or up to 120ms),
        // releasing immediately if any user input or window switch occurs.
        for _ in 0..12 {
            std::thread::sleep(Duration::from_millis(10));
            if INPUT_GENERATION.load(Ordering::SeqCst) != expected_gen {
                break;
            }
            if unsafe { GetForegroundWindow() != target_hwnd } {
                break;
            }
            if unsafe { GetClipboardSequenceNumber() != seq_before } {
                std::thread::sleep(Duration::from_millis(10));
                break;
            }
        }

        drop(ctrl_guard);
        true
    }

    fn execute_copy(req: &CopyRequest) -> CopyOutcome {
        let target_hwnd = HWND(req.target_hwnd as *mut std::ffi::c_void);

        // Layer 3A: Native Win32 Edit/RichEdit/Scintilla check via GetGUIThreadInfo (no AttachThreadInput!).
        let (focused_hwnd, has_active_caret) = match inspect_native_focus(target_hwnd) {
            NativeFocusState::BusyAbort | NativeFocusState::NativeEmptyAbort => {
                return CopyOutcome::Aborted;
            }
            NativeFocusState::NativeCopyable(focused_hwnd) => {
                if INPUT_GENERATION.load(Ordering::SeqCst) != req.expected_gen {
                    return CopyOutcome::Aborted;
                }
                let ok = unsafe {
                    SendMessageTimeoutW(
                        focused_hwnd,
                        WM_COPY,
                        WPARAM(0),
                        LPARAM(0),
                        SMTO_ABORTIFHUNG,
                        100,
                        None,
                    )
                };
                return if ok.0 != 0 {
                    CopyOutcome::TriggeredViaMessageOrKey
                } else {
                    CopyOutcome::Aborted
                };
            }
            NativeFocusState::NonNative {
                focused_hwnd,
                has_active_caret,
            } => (focused_hwnd, has_active_caret),
        };

        // Layer 3B: Windows UI Automation zero-keystroke selection read & editable/chrome filter.
        let mut uia_outcome = probe_uia_selection(req.down_pt, req.up_pt, req.kind);

        // Chromium/Electron apps lazily build their UIA tree upon the first UIA query.
        // Perform one brief zero-keystroke retry so first-time selections (including inside
        // browser/Electron inputs) still succeed via UIA without ever touching SendInput.
        if matches!(
            uia_outcome,
            UiaProbeOutcome::Unavailable | UiaProbeOutcome::EditableNoSelection
        ) {
            let exe_name = get_foreground_process_name(target_hwnd);
            if is_lazy_uia_process(exe_name.as_deref()) {
                std::thread::sleep(Duration::from_millis(LAZY_UIA_RETRY_DELAY_MS));
                let current_fg = unsafe { GetForegroundWindow() };
                if INPUT_GENERATION.load(Ordering::SeqCst) != req.expected_gen
                    || current_fg != target_hwnd
                {
                    return CopyOutcome::Aborted;
                }
                uia_outcome = probe_uia_selection(req.down_pt, req.up_pt, req.kind);
            }
        }

        match uia_outcome {
            UiaProbeOutcome::SelectedText(selected) => {
                if INPUT_GENERATION.load(Ordering::SeqCst) != req.expected_gen {
                    return CopyOutcome::Aborted;
                }
                if crate::core::content_policy::is_sensitive_credential_candidate(&selected) {
                    return CopyOutcome::Aborted;
                }
                if let Ok(mut cb) = arboard::Clipboard::new() {
                    if cb.set_text(selected.clone()).is_ok() {
                        return CopyOutcome::CopiedDirectly(selected);
                    }
                }
                return CopyOutcome::Aborted;
            }
            UiaProbeOutcome::AbortHard | UiaProbeOutcome::EditableNoSelection => {
                return CopyOutcome::Aborted;
            }
            UiaProbeOutcome::Unavailable => {}
        }

        // Layer 4: Zero-keystroke default gate + hard fuses before any synthetic Ctrl+C fallback.
        // 1. Default mode strictly forbids synthetic Ctrl+C injection (0% chance of stray 'c').
        if !req.allow_key_fallback {
            return CopyOutcome::Aborted;
        }
        // 2. Never inject Ctrl+C when a text caret is active, on double-clicks, or inside RDP/VDI sessions.
        if has_active_caret || req.kind == TriggerKind::DoubleClick || is_remote_session() {
            return CopyOutcome::Aborted;
        }
        // 3. For non-I-beam drags on legacy surfaces, enforce a clearer logical drag sweep.
        if !req.both_ibeam {
            let inv_scale = 1.0 / req.dpi_scale.max(1.0);
            let logical_dx = (req.up_pt.0 - req.down_pt.0).abs() as f32 * inv_scale;
            let logical_dy = (req.up_pt.1 - req.down_pt.1).abs() as f32 * inv_scale;
            let logical_dist = (logical_dx * logical_dx + logical_dy * logical_dy).sqrt();
            if logical_dx < DRAG_NON_IBEAM_MIN_LOGICAL_DX
                && logical_dist < DRAG_NON_IBEAM_MIN_LOGICAL_DIST
            {
                return CopyOutcome::Aborted;
            }
        }

        // Layer 5: Serialized, verified staged Ctrl+C fallback (shared lock with auto-paste).
        let Some(_exec_guard) = SYNTHETIC_INPUT_LOCK.try_lock() else {
            return CopyOutcome::Aborted;
        };

        let current_fg = unsafe { GetForegroundWindow() };
        if INPUT_GENERATION.load(Ordering::SeqCst) != req.expected_gen
            || current_fg != target_hwnd
            || is_excluded_context()
        {
            return CopyOutcome::Aborted;
        }

        if send_safe_ctrl_c(req.expected_gen, target_hwnd, focused_hwnd) {
            CopyOutcome::TriggeredViaMessageOrKey
        } else {
            CopyOutcome::Aborted
        }
    }

    const MAX_CONCURRENT_COPY_TASKS: usize = 4;
    static ACTIVE_COPY_TASKS: std::sync::atomic::AtomicUsize =
        std::sync::atomic::AtomicUsize::new(0);

    struct CopyTaskSlotGuard;
    impl Drop for CopyTaskSlotGuard {
        fn drop(&mut self) {
            ACTIVE_COPY_TASKS.fetch_sub(1, Ordering::AcqRel);
        }
    }

    fn spawn_bounded_copy_task(req: CopyRequest) {
        let mut current = ACTIVE_COPY_TASKS.load(Ordering::Acquire);
        loop {
            if current >= MAX_CONCURRENT_COPY_TASKS {
                return;
            }
            match ACTIVE_COPY_TASKS.compare_exchange_weak(
                current,
                current + 1,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => break,
                Err(next) => current = next,
            }
        }
        if std::thread::Builder::new()
            .name("qollect-copy-select".to_string())
            .spawn(move || {
                let _guard = CopyTaskSlotGuard;
                run_copy_task(req);
            })
            .is_err()
        {
            ACTIVE_COPY_TASKS.fetch_sub(1, Ordering::AcqRel);
        }
    }

    fn run_copy_task(req: CopyRequest) {
        let target_hwnd = HWND(req.target_hwnd as *mut std::ffi::c_void);
        if target_hwnd.is_invalid() {
            return;
        }

        std::thread::sleep(Duration::from_millis(SELECTION_SETTLE_DELAY_MS));

        let current_fg = unsafe { GetForegroundWindow() };
        if INPUT_GENERATION.load(Ordering::SeqCst) != req.expected_gen
            || current_fg != target_hwnd
            || is_excluded_context()
        {
            return;
        }

        let is_still_active = COPY_ON_SELECT_STATE
            .try_lock()
            .and_then(|g| g.clone())
            .map(|s| s.is_active())
            .unwrap_or(false);
        if !is_still_active {
            return;
        }

        // Capture previous clipboard text only after settle & exclusion gates pass.
        // In Smart Replace mode, inspect clipboard formats first so we NEVER clobber a user's
        // copied image, file list (CF_HDROP), or >64 KiB text that we cannot restore.
        const MAX_SMART_REPLACE_PRESERVED_BYTES: usize = 64 * 1024;
        let preserved_text = if req.is_smart_replace {
            const CF_BITMAP_FMT: u32 = 2;
            const CF_DIB_FMT: u32 = 8;
            const CF_HDROP_FMT: u32 = 15;
            const CF_UNICODETEXT_FMT: u32 = 13;
            let has_non_text_only = unsafe {
                (IsClipboardFormatAvailable(CF_HDROP_FMT).is_ok()
                    || IsClipboardFormatAvailable(CF_DIB_FMT).is_ok()
                    || IsClipboardFormatAvailable(CF_BITMAP_FMT).is_ok())
                    && IsClipboardFormatAvailable(CF_UNICODETEXT_FMT).is_err()
            };
            if has_non_text_only {
                return;
            }
            let current_text = arboard::Clipboard::new()
                .ok()
                .and_then(|mut cb| cb.get_text().ok());
            if let Some(ref text) = current_text {
                if text.len() > MAX_SMART_REPLACE_PRESERVED_BYTES {
                    return;
                }
            }
            current_text.filter(|t| !t.trim().is_empty())
        } else {
            None
        };

        // Arm Smart Replace BEFORE overwriting the clipboard so a rapid Ctrl+V during the
        // 60ms WM_COPY/Ctrl+C settle window still restores the previous clipboard text.
        let armed_early = if req.is_smart_replace {
            if let Some(ref old_text) = preserved_text {
                let mut r_tracker = REPLACE_TRACKER.lock();
                r_tracker.armed = true;
                r_tracker.target_hwnd = req.target_hwnd;
                r_tracker.preserved_text = Some(old_text.clone());
                r_tracker.trigger_time = Instant::now();
                true
            } else {
                false
            }
        } else {
            false
        };

        let typing_gen_before_copy = TYPING_GENERATION.load(Ordering::SeqCst);
        let outcome = execute_copy(&req);
        if !req.is_smart_replace {
            return;
        }

        let Some(old_text) = preserved_text else {
            return;
        };

        let disarm_smart_replace = || {
            let mut r_tracker = REPLACE_TRACKER.lock();
            if r_tracker.armed && r_tracker.target_hwnd == req.target_hwnd {
                r_tracker.armed = false;
                r_tracker.preserved_text = None;
            }
        };

        let new_text = match outcome {
            CopyOutcome::Aborted => {
                if armed_early {
                    disarm_smart_replace();
                }
                return;
            }
            CopyOutcome::CopiedDirectly(text) => Some(text),
            CopyOutcome::TriggeredViaMessageOrKey => {
                // Wait briefly for host app to populate clipboard with selected text.
                std::thread::sleep(Duration::from_millis(60));
                arboard::Clipboard::new()
                    .ok()
                    .and_then(|mut cb| cb.get_text().ok())
            }
        };

        // If user started typing non-modifier keys or nothing new was copied, disarm.
        if TYPING_GENERATION.load(Ordering::SeqCst) != typing_gen_before_copy {
            if armed_early {
                disarm_smart_replace();
            }
            return;
        }
        let valid_new = new_text
            .as_deref()
            .is_some_and(|new_t| new_t != old_text && !new_t.trim().is_empty());
        if valid_new {
            let mut r_tracker = REPLACE_TRACKER.lock();
            if r_tracker.armed || !armed_early {
                r_tracker.armed = true;
                r_tracker.target_hwnd = req.target_hwnd;
                r_tracker.preserved_text = Some(old_text);
                r_tracker.trigger_time = Instant::now();
            }
        } else if armed_early {
            disarm_smart_replace();
        }
    }

    unsafe extern "system" fn mouse_hook_proc(
        n_code: i32,
        w_param: WPARAM,
        l_param: LPARAM,
    ) -> LRESULT {
        if n_code >= 0 && l_param.0 != 0 {
            let state_opt = COPY_ON_SELECT_STATE
                .try_lock()
                .and_then(|guard| guard.clone());
            if let Some(state) = state_opt {
                if state.is_active() {
                    let msg = w_param.0 as u32;
                    let info = &*(l_param.0 as *const MSLLHOOKSTRUCT);
                    let pt = (info.pt.x, info.pt.y);

                    // Skip synthetic/injected mouse events (LLMHF_INJECTED = 0x1, LLMHF_LOWER_IL_INJECTED = 0x2)
                    let flags_raw: u32 = std::mem::transmute_copy(&info.flags);
                    let is_injected = (flags_raw & 0x3) != 0;

                    if !is_injected {
                        match msg {
                            WM_RBUTTONDOWN | WM_MBUTTONDOWN => {
                                INPUT_GENERATION.fetch_add(1, Ordering::SeqCst);
                                if let Some(mut tracker) = CLICK_TRACKER.try_lock() {
                                    tracker.down_valid = false;
                                }
                            }
                            WM_MOUSEWHEEL => {
                                // Only cancel pending copy when not mid-drag (preserve drag-while-scrolling).
                                if let Some(tracker) = CLICK_TRACKER.try_lock() {
                                    if !tracker.down_valid {
                                        INPUT_GENERATION.fetch_add(1, Ordering::SeqCst);
                                    }
                                }
                            }
                            WM_LBUTTONDOWN => {
                                let now = Instant::now();
                                let new_gen = INPUT_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
                                // Resolve the window actually under the cursor so drag-selecting in
                                // an unfocused side-by-side window matches WM_LBUTTONUP's foreground window.
                                let pt_hwnd = WindowFromPoint(POINT { x: pt.0, y: pt.1 });
                                let root_hwnd = if !pt_hwnd.is_invalid() {
                                    GetAncestor(pt_hwnd, GA_ROOT)
                                } else {
                                    HWND::default()
                                };
                                let fg = if !root_hwnd.is_invalid() {
                                    root_hwnd
                                } else {
                                    GetForegroundWindow()
                                };
                                let win_rect = if !fg.is_invalid() {
                                    get_window_rect(fg)
                                } else {
                                    None
                                };
                                let in_client =
                                    !fg.is_invalid() && is_point_in_client_area(fg, pt);
                                let cursor = current_cursor_handle();

                                if let Some(mut tracker) = CLICK_TRACKER.try_lock() {
                                    tracker.down_valid = true;
                                    tracker.down_pt = pt;
                                    tracker.down_time = now;
                                    tracker.down_hwnd = fg.0 as isize;
                                    tracker.down_win_rect = win_rect;
                                    tracker.down_cursor = cursor;
                                    tracker.down_in_client = in_client;
                                    tracker.down_generation = new_gen;
                                }
                            }
                            WM_LBUTTONUP => {
                                let now = Instant::now();
                                let up_fg = GetForegroundWindow();
                                let up_hwnd = up_fg.0 as isize;
                                let up_cursor = current_cursor_handle();
                                let up_win_rect = if !up_fg.is_invalid() {
                                    get_window_rect(up_fg)
                                } else {
                                    None
                                };

                                if let Some(mut tracker) = CLICK_TRACKER.try_lock() {
                                    let was_valid_down = tracker.down_valid;
                                    tracker.down_valid = false;

                                    let down_pt = tracker.down_pt;
                                    let down_time = tracker.down_time;
                                    let down_hwnd = tracker.down_hwnd;
                                    let down_win_rect = tracker.down_win_rect;
                                    let down_cursor = tracker.down_cursor;
                                    let down_in_client = tracker.down_in_client;
                                    let down_gen = tracker.down_generation;
                                    let last_clean_pt = tracker.last_clean_click_pt;
                                    let last_clean_time = tracker.last_clean_click_time;
                                    let last_clean_hwnd = tracker.last_clean_click_hwnd;
                                    let last_trigger = tracker.last_trigger_time;
                                    let last_dbl_trigger = tracker.last_double_click_trigger_time;

                                    let dpi_scale = system_dpi_scale();
                                    let dx = (pt.0 - down_pt.0) as f32 / dpi_scale;
                                    let dy = (pt.1 - down_pt.1) as f32 / dpi_scale;
                                    let logical_dist_sq = dx * dx + dy * dy;
                                    let hold_ms = now.duration_since(down_time).as_millis();

                                    let current_gen = INPUT_GENERATION.load(Ordering::SeqCst);
                                    let no_intervening_input = current_gen == down_gen;
                                    let recently_typed = TYPING_TRACKER
                                        .try_lock()
                                        .map(|t| {
                                            now.duration_since(t.last_keyboard_activity).as_millis()
                                                < TYPING_QUIET_WINDOW_MS
                                        })
                                        .unwrap_or(true);

                                    // Validate geometric/window integrity before classifying gesture.
                                    let same_window = up_hwnd != 0 && up_hwnd == down_hwnd;
                                    let window_unmoved = rects_equal(down_win_rect, up_win_rect);
                                    let cursor_allowed = !is_excluded_cursor(down_cursor)
                                        && !is_excluded_cursor(up_cursor);
                                    let both_ibeam = is_ibeam_cursor(down_cursor)
                                        && is_ibeam_cursor(up_cursor);

                                    // Track clean single clicks for accurate double-click detection.
                                    let is_clean_click = was_valid_down
                                        && logical_dist_sq
                                            <= (DOUBLE_CLICK_MAX_LOGICAL_DRIFT
                                                * DOUBLE_CLICK_MAX_LOGICAL_DRIFT)
                                        && hold_ms <= DOUBLE_CLICK_MAX_HOLD_MS
                                        && same_window
                                        && down_in_client;

                                    // 1. DPI-normalized drag selection check
                                    let is_drag = was_valid_down
                                        && same_window
                                        && window_unmoved
                                        && down_in_client
                                        && cursor_allowed
                                        && no_intervening_input
                                        && !recently_typed
                                        && logical_dist_sq
                                            >= (DRAG_MIN_LOGICAL_DIST * DRAG_MIN_LOGICAL_DIST)
                                        && hold_ms >= DRAG_MIN_HOLD_MS
                                        && hold_ms <= DRAG_MAX_HOLD_MS;

                                    // 2. Double-click word selection check (zero-keystroke only)
                                    let is_double_click = if state.is_double_click_enabled()
                                        && is_clean_click
                                        && window_unmoved
                                        && cursor_allowed
                                        && no_intervening_input
                                        && !recently_typed
                                        && last_clean_hwnd == up_hwnd
                                        && now.duration_since(last_dbl_trigger).as_millis()
                                            > DOUBLE_CLICK_COOLDOWN_MS
                                    {
                                        let dbl_time_limit = GetDoubleClickTime().max(200) as u128;
                                        let cx_dbl = GetSystemMetrics(SM_CXDOUBLECLK).max(4);
                                        let cy_dbl = GetSystemMetrics(SM_CYDOUBLECLK).max(4);
                                        let interval =
                                            now.duration_since(last_clean_time).as_millis();
                                        let click_dx = (pt.0 - last_clean_pt.0).abs();
                                        let click_dy = (pt.1 - last_clean_pt.1).abs();
                                        interval <= dbl_time_limit
                                            && click_dx <= cx_dbl
                                            && click_dy <= cy_dbl
                                    } else {
                                        false
                                    };

                                    if is_clean_click {
                                        tracker.last_clean_click_pt = pt;
                                        tracker.last_clean_click_time = now;
                                        tracker.last_clean_click_hwnd = up_hwnd;
                                    } else {
                                        tracker.last_clean_click_hwnd = 0;
                                    }

                                    let trigger_kind = if is_drag {
                                        Some(TriggerKind::Drag)
                                    } else if is_double_click {
                                        Some(TriggerKind::DoubleClick)
                                    } else {
                                        None
                                    };

                                    if let Some(kind) = trigger_kind {
                                        if now.duration_since(last_trigger).as_millis()
                                            > TRIGGER_DEBOUNCE_MS
                                            && !is_fast_excluded_in_hook()
                                        {
                                            tracker.last_trigger_time = now;
                                            if kind == TriggerKind::DoubleClick {
                                                tracker.last_double_click_trigger_time = now;
                                            }
                                            let req = CopyRequest {
                                                target_hwnd: up_hwnd,
                                                down_pt,
                                                up_pt: pt,
                                                dpi_scale,
                                                kind,
                                                both_ibeam,
                                                expected_gen: current_gen,
                                                is_smart_replace: state.is_smart_replace_enabled(),
                                                allow_key_fallback: state
                                                    .is_key_fallback_enabled(),
                                            };
                                            drop(tracker);
                                            spawn_bounded_copy_task(req);
                                        }
                                    } else {
                                        drop(tracker);
                                        // User clicked elsewhere to move cursor or deselect -> disarm smart replace.
                                        if let Some(mut r_tracker) = REPLACE_TRACKER.try_lock() {
                                            if r_tracker.armed {
                                                r_tracker.armed = false;
                                                r_tracker.preserved_text = None;
                                            }
                                        }
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
        }

        CallNextHookEx(HHOOK::default(), n_code, w_param, l_param)
    }

    unsafe extern "system" fn keyboard_hook_proc(
        n_code: i32,
        w_param: WPARAM,
        l_param: LPARAM,
    ) -> LRESULT {
        if n_code >= 0 && l_param.0 != 0 {
            let state_opt = COPY_ON_SELECT_STATE
                .try_lock()
                .and_then(|guard| guard.clone());
            if let Some(state) = state_opt {
                if state.is_active() {
                    let msg = w_param.0 as u32;
                    let is_key_down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
                    let is_key_up = msg == WM_KEYUP || msg == WM_SYSKEYUP;

                    if is_key_down || is_key_up {
                        let kbd = &*(l_param.0 as *const KBDLLHOOKSTRUCT);
                        let is_qollect_self_injected = kbd.dwExtraInfo
                            == QOLLECT_INJECTED_EXTRA_INFO
                            || kbd.dwExtraInfo == QOLLECT_PASTE_EXTRA_INFO;

                        if !is_qollect_self_injected {
                            // ANY non-Qollect key press OR release (including physical Ctrl-Up or
                            // external IME/macro/RDP injected keys) immediately invalidates pending copies.
                            INPUT_GENERATION.fetch_add(1, Ordering::SeqCst);

                            if let Some(mut typing) = TYPING_TRACKER.try_lock() {
                                typing.last_keyboard_activity = Instant::now();
                            }

                            if is_key_down {
                                let vk = kbd.vkCode;
                                let is_modifier = vk == VK_CONTROL.0 as u32
                                    || vk == VK_LCONTROL.0 as u32
                                    || vk == VK_RCONTROL.0 as u32
                                    || vk == VK_MENU.0 as u32
                                    || vk == VK_LMENU.0 as u32
                                    || vk == VK_RMENU.0 as u32
                                    || vk == VK_SHIFT.0 as u32
                                    || vk == VK_LSHIFT.0 as u32
                                    || vk == VK_RSHIFT.0 as u32
                                    || vk == VK_LWIN.0 as u32
                                    || vk == VK_RWIN.0 as u32;
                                if !is_modifier {
                                    TYPING_GENERATION.fetch_add(1, Ordering::SeqCst);
                                }
                            }

                            if is_key_down && state.is_smart_replace_enabled() {
                                let vk = kbd.vkCode;
                                let is_modifier = vk == VK_CONTROL.0 as u32
                                    || vk == VK_LCONTROL.0 as u32
                                    || vk == VK_RCONTROL.0 as u32
                                    || vk == VK_MENU.0 as u32
                                    || vk == VK_LMENU.0 as u32
                                    || vk == VK_RMENU.0 as u32
                                    || vk == VK_SHIFT.0 as u32
                                    || vk == VK_LSHIFT.0 as u32
                                    || vk == VK_RSHIFT.0 as u32
                                    || vk == VK_LWIN.0 as u32
                                    || vk == VK_RWIN.0 as u32;

                                let is_ctrl = is_vk_down(VK_CONTROL)
                                    || is_vk_down(VK_LCONTROL)
                                    || is_vk_down(VK_RCONTROL);
                                let is_alt = is_vk_down(VK_MENU)
                                    || is_vk_down(VK_LMENU)
                                    || is_vk_down(VK_RMENU);
                                let is_win = is_vk_down(VK_LWIN) || is_vk_down(VK_RWIN);

                                // Detect Ctrl+V (0x56 is virtual key code for 'V')
                                if vk == 0x56 && is_ctrl && !is_alt && !is_win {
                                    if let Some(mut r_tracker) = REPLACE_TRACKER.try_lock() {
                                        if r_tracker.armed {
                                            let now = Instant::now();
                                            let cur_hwnd = GetForegroundWindow();
                                            let text_to_restore = if now
                                                .duration_since(r_tracker.trigger_time)
                                                .as_secs()
                                                <= 5
                                                && cur_hwnd.0 as isize == r_tracker.target_hwnd
                                            {
                                                r_tracker.preserved_text.take()
                                            } else {
                                                r_tracker.preserved_text = None;
                                                None
                                            };
                                            r_tracker.armed = false;
                                            drop(r_tracker);

                                            if let Some(text) = text_to_restore {
                                                // Non-blocking <1ms write so WH_KEYBOARD_LL can never
                                                // hit Windows' LowLevelHooksTimeout and be silently unhooked.
                                                let _ = try_set_clipboard_text_nonblocking(&text);
                                            }
                                        }
                                    }
                                } else {
                                    const VK_BACK_CODE: u32 = 0x08;
                                    const VK_DELETE_CODE: u32 = 0x2E;
                                    let is_del = vk == VK_BACK_CODE || vk == VK_DELETE_CODE;

                                    if !is_modifier && !is_del {
                                        if let Some(mut r_tracker) = REPLACE_TRACKER.try_lock() {
                                            if r_tracker.armed {
                                                r_tracker.armed = false;
                                                r_tracker.preserved_text = None;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        CallNextHookEx(HHOOK::default(), n_code, w_param, l_param)
    }

    struct HookThreadHandle {
        thread_id: u32,
        join_handle: std::thread::JoinHandle<()>,
    }

    static HOOK_RUNTIME: LazyLock<Mutex<Option<HookThreadHandle>>> =
        LazyLock::new(|| Mutex::new(None));

    /// Install or uninstall WH_MOUSE_LL / WH_KEYBOARD_LL strictly on demand.
    /// When copy-on-select is disabled (default), no global keyboard/mouse hooks exist in the process.
    pub fn sync_hook_lifecycle(enabled: bool) {
        let mut runtime = HOOK_RUNTIME.lock();

        if enabled {
            if runtime.is_some() {
                return;
            }

            let (tx, rx) = std::sync::mpsc::channel::<Option<u32>>();
            let join_handle = std::thread::spawn(move || unsafe {
                // Force creation of the thread message queue before publishing thread_id
                // so PostThreadMessageW(WM_QUIT) can never race ahead of queue creation.
                let mut init_msg = MSG::default();
                let _ = PeekMessageW(&mut init_msg, HWND::default(), 0, 0, PM_NOREMOVE);

                let mouse_hook = SetWindowsHookExW(
                    WH_MOUSE_LL,
                    Some(mouse_hook_proc),
                    HINSTANCE::default(),
                    0,
                );
                let kbd_hook = SetWindowsHookExW(
                    WH_KEYBOARD_LL,
                    Some(keyboard_hook_proc),
                    HINSTANCE::default(),
                    0,
                );

                let mouse_ok = mouse_hook.is_ok();
                let kbd_ok = kbd_hook.is_ok();

                // Require BOTH mouse and keyboard hooks to succeed; running mouse without
                // keyboard hook would blind typing/modifier-release cancellation.
                if mouse_ok && kbd_ok {
                    let tid = GetCurrentThreadId();
                    let _ = tx.send(Some(tid));
                    println!(
                        "[CopyOnSelect] Low-level hooks installed on demand (mouse: {}, keyboard: {}, tid: {})",
                        mouse_ok, kbd_ok, tid
                    );
                    crate::crash_log::log_runtime(
                        "INFO",
                        "copy_on_select",
                        &format!("low-level hooks installed (tid={})", tid),
                    );

                    let mut msg = MSG::default();
                    while GetMessageW(&mut msg, HWND::default(), 0, 0).0 > 0 {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }

                    if let Ok(h) = mouse_hook {
                        let _ = UnhookWindowsHookEx(h);
                    }
                    if let Ok(h) = kbd_hook {
                        let _ = UnhookWindowsHookEx(h);
                    }
                    println!("[CopyOnSelect] Low-level hooks uninstalled");
                } else {
                    if let Ok(h) = mouse_hook {
                        let _ = UnhookWindowsHookEx(h);
                    }
                    if let Ok(h) = kbd_hook {
                        let _ = UnhookWindowsHookEx(h);
                    }
                    let _ = tx.send(None);
                    eprintln!(
                        "[CopyOnSelect] Failed to install both low-level hooks (mouse: {}, keyboard: {}); aborted safely",
                        mouse_ok, kbd_ok
                    );
                    crate::crash_log::log_runtime(
                        "ERROR",
                        "copy_on_select",
                        &format!(
                            "failed to install both low-level hooks (mouse={}, keyboard={})",
                            mouse_ok, kbd_ok
                        ),
                    );
                }
            });

            match rx.recv() {
                Ok(Some(thread_id)) => {
                    *runtime = Some(HookThreadHandle {
                        thread_id,
                        join_handle,
                    });
                }
                _ => {
                    let _ = join_handle.join();
                }
            }
        } else if let Some(handle) = runtime.take() {
            CLICK_TRACKER.lock().down_valid = false;
            {
                let mut replace = REPLACE_TRACKER.lock();
                replace.armed = false;
                replace.preserved_text = None;
            }

            unsafe {
                let _ = PostThreadMessageW(handle.thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
            }
            let _ = handle.join_handle.join();
        }
    }

    pub fn start_monitor(state: Arc<CopyOnSelectState>) {
        let enabled = state.is_enabled();
        *COPY_ON_SELECT_STATE.lock() = Some(state);

        if enabled {
            sync_hook_lifecycle(true);
        } else {
            println!("[CopyOnSelect] Disabled at startup; low-level hooks not installed");
        }
    }
}

pub fn cancel_pending_copy() {
    #[cfg(target_os = "windows")]
    {
        windows_impl::cancel_pending_copy();
    }
}

#[cfg(target_os = "windows")]
pub fn lock_synthetic_input() -> parking_lot::MutexGuard<'static, ()> {
    windows_impl::lock_synthetic_input()
}

pub fn start_copy_on_select_monitor(state: Arc<CopyOnSelectState>) {
    #[cfg(target_os = "windows")]
    {
        windows_impl::start_monitor(state);
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = state;
    }
}

pub fn stop_copy_on_select_monitor() {
    #[cfg(target_os = "windows")]
    {
        windows_impl::sync_hook_lifecycle(false);
    }
}
