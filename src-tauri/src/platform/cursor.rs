/// Cross-platform cursor position retrieval.

#[derive(Debug, Clone, Copy)]
pub struct CursorPosition {
    pub x: i32,
    pub y: i32,
}

/// Returns the current global cursor position in screen coordinates.
/// Falls back to (0, 0) on failure.
pub fn get_cursor_position() -> CursorPosition {
    platform_impl::get_cursor_position_impl()
}

// ── Windows ──────────────────────────────────────────────────────────

#[cfg(target_os = "windows")]
mod platform_impl {
    use super::CursorPosition;

    pub fn get_cursor_position_impl() -> CursorPosition {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

        let mut point = POINT { x: 0, y: 0 };
        unsafe {
            let _ = GetCursorPos(&mut point);
        }
        CursorPosition {
            x: point.x,
            y: point.y,
        }
    }
}

// ── Linux ────────────────────────────────────────────────────────────

#[cfg(target_os = "linux")]
mod platform_impl {
    use super::CursorPosition;
    use x11rb::connection::Connection;

    pub fn get_cursor_position_impl() -> CursorPosition {
        if let Ok(pos) = query_x11_cursor() {
            return pos;
        }
        CursorPosition { x: 0, y: 0 }
    }

    fn query_x11_cursor() -> Result<CursorPosition, Box<dyn std::error::Error>> {
        let (conn, screen_num) = x11rb::connect(None)?;
        let screen = conn
            .setup()
            .roots
            .get(screen_num)
            .or_else(|| conn.setup().roots.first())
            .ok_or("No X11 root screens available")?;
        let reply = x11rb::protocol::xproto::query_pointer(&conn, screen.root)?.reply()?;
        Ok(CursorPosition {
            x: reply.root_x as i32,
            y: reply.root_y as i32,
        })
    }
}

// ── macOS ────────────────────────────────────────────────────────────

#[cfg(target_os = "macos")]
mod platform_impl {
    use super::CursorPosition;
    use std::ffi::c_void;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    type CGDirectDisplayID = u32;
    type CGError = i32;

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventCreate(source: *const c_void) -> *const c_void;
        fn CGEventGetLocation(event: *const c_void) -> CGPoint;
        fn CGGetDisplaysWithPoint(
            point: CGPoint,
            max_displays: u32,
            displays: *mut CGDirectDisplayID,
            matching_display_count: *mut u32,
        ) -> CGError;
        fn CGMainDisplayID() -> CGDirectDisplayID;
        fn CGDisplayCopyDisplayMode(display: CGDirectDisplayID) -> *const c_void;
        fn CGDisplayModeGetWidth(mode: *const c_void) -> usize;
        fn CGDisplayModeGetPixelWidth(mode: *const c_void) -> usize;
        fn CGDisplayModeRelease(mode: *const c_void);
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(cf: *const c_void);
    }

    /// Uses thread-safe CoreGraphics APIs (no AppKit main-thread requirement or autorelease leak)
    /// and scales by the backing scale factor of the display actually containing the cursor.
    pub fn get_cursor_position_impl() -> CursorPosition {
        unsafe {
            let event = CGEventCreate(std::ptr::null());
            if event.is_null() {
                return CursorPosition { x: 0, y: 0 };
            }
            let loc = CGEventGetLocation(event);
            CFRelease(event);

            let mut display_id: CGDirectDisplayID = 0;
            let mut count: u32 = 0;
            let rc = CGGetDisplaysWithPoint(loc, 1, &mut display_id, &mut count);
            let target_display = if rc == 0 && count > 0 {
                display_id
            } else {
                CGMainDisplayID()
            };

            let mut scale = 1.0_f64;
            let mode = CGDisplayCopyDisplayMode(target_display);
            if !mode.is_null() {
                let logical_w = CGDisplayModeGetWidth(mode);
                let pixel_w = CGDisplayModeGetPixelWidth(mode);
                CGDisplayModeRelease(mode);
                if logical_w > 0 && pixel_w > 0 {
                    let computed = pixel_w as f64 / logical_w as f64;
                    if computed.is_finite() && computed > 0.0 {
                        scale = computed;
                    }
                }
            }

            CursorPosition {
                x: (loc.x * scale).round() as i32,
                y: (loc.y * scale).round() as i32,
            }
        }
    }
}
