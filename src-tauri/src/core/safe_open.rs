use std::path::{Path, PathBuf};

const DANGEROUS_EXECUTABLE_EXTENSIONS: &[&str] = &[
    "exe",
    "bat",
    "cmd",
    "ps1",
    "psm1",
    "psd1",
    "vbs",
    "vbe",
    "js",
    "jse",
    "wsf",
    "wsh",
    "scr",
    "msi",
    "msp",
    "com",
    "pif",
    "hta",
    "lnk",
    "reg",
    "inf",
    "cpl",
    "jar",
    "sh",
    "command",
    "app",
    "desktop",
    "url",
    "scf",
    "library-ms",
    "searchconnector-ms",
    "settingcontent-ms",
    "chm",
    "msc",
    "diagcab",
    "msix",
    "appx",
    "appinstaller",
    "application",
    "iso",
    "img",
    "vhd",
    "vhdx",
    "py",
    "pyw",
    "pkg",
    "dmg",
    "workflow",
    "scpt",
    "appimage",
];

/// Validate an external web URL strictly to `http` or `https` with zero control characters.
pub fn validate_http_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("URL cannot be empty".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("URL contains control characters".to_string());
    }
    let parsed = url::Url::parse(trimmed).map_err(|_| "Invalid URL".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(format!("Unsupported URL scheme: {}", parsed.scheme()));
    }
    if parsed.host_str().is_none() {
        return Err("URL must include a host".to_string());
    }
    Ok(parsed.as_str().to_string())
}

pub fn is_unc_or_network_path(raw: &str) -> bool {
    let bytes = raw.trim().as_bytes();
    bytes.len() >= 2 && matches!(bytes[0], b'\\' | b'/') && matches!(bytes[1], b'\\' | b'/')
}

pub fn is_dangerous_executable_path(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let lower = ext.to_ascii_lowercase();
    DANGEROUS_EXECUTABLE_EXTENSIONS.contains(&lower.as_str())
}

/// Canonical containment check preventing path traversal / symlink escape outside `base_dir`.
pub fn is_path_within_dir(candidate: &Path, base_dir: &Path) -> bool {
    let Ok(canonical_base) = std::fs::canonicalize(base_dir) else {
        return false;
    };
    let Ok(canonical_candidate) = std::fs::canonicalize(candidate) else {
        return false;
    };
    canonical_candidate.starts_with(&canonical_base)
}

/// Canonicalize a local filesystem path while rejecting both literal UNC paths and symlinks
/// resolving to remote UNC shares (`\\?\UNC\...`).
pub fn canonicalize_non_unc_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("File path is empty".to_string());
    }
    if is_unc_or_network_path(trimmed) {
        return Err("Remote UNC/network paths are blocked for security".to_string());
    }
    let canonical = std::fs::canonicalize(Path::new(trimmed))
        .map_err(|_| "Local file or directory does not exist".to_string())?;
    let canonical_str = canonical.to_string_lossy();
    if canonical_str.starts_with("\\\\?\\UNC\\") {
        return Err("Remote UNC/network paths are blocked for security".to_string());
    }
    Ok(canonical)
}

/// Returns `true` when `canonical` points inside Qollect's private app data directory
/// (`qollect.db`, `config.master.key`, logs, etc.), excluding the managed `images/` folder.
pub fn is_sensitive_app_data_path(canonical: &Path) -> bool {
    let app_dir = crate::config::secure_store::authoritative_app_data_dir();
    let Ok(canonical_app_dir) = std::fs::canonicalize(&app_dir) else {
        return false;
    };
    if !canonical.starts_with(&canonical_app_dir) {
        return false;
    }
    let images_dir = app_dir.join("images");
    if let Ok(canonical_images) = std::fs::canonicalize(&images_dir) {
        if canonical.starts_with(&canonical_images) {
            return false;
        }
    }
    true
}

#[cfg(target_os = "windows")]
fn to_wide_null(s: &str) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    std::ffi::OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(target_os = "windows")]
fn shell_execute_open(target: &str) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let verb = to_wide_null("open");
    let file = to_wide_null(target);
    let result = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(file.as_ptr()),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
    let code = result.0 as isize;
    if code <= 32 {
        return Err(format!("ShellExecuteW failed with code {}", code));
    }
    Ok(())
}

/// Safely open an `http://` or `https://` URL directly via OS shell API (never `cmd /C start`).
pub fn open_http_url(raw: &str) -> Result<(), String> {
    let validated = validate_http_url(raw)?;

    #[cfg(target_os = "windows")]
    {
        return shell_execute_open(&validated);
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&validated)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {}", e))?;
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&validated)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {}", e))?;
        return Ok(());
    }

    #[allow(unreachable_code)]
    Ok(())
}

/// Safely open an existing local non-UNC, non-executable file or directory.
pub fn open_local_file_safely(raw_path: &str) -> Result<(), String> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err("File path is empty".to_string());
    }
    if is_unc_or_network_path(trimmed) {
        return Err("Opening remote UNC/network paths directly is blocked for security".to_string());
    }
    let path = Path::new(trimmed);
    let canonical = std::fs::canonicalize(path)
        .map_err(|_| "Local file or directory does not exist".to_string())?;
    let canonical_str = canonical.to_string_lossy();
    // On Windows canonicalize adds `\\?\` prefix for local paths; strip only for local drive paths,
    // while explicitly rejecting `\\?\UNC\...`.
    if canonical_str.starts_with("\\\\?\\UNC\\") {
        return Err("Opening remote UNC/network paths directly is blocked for security".to_string());
    }
    let clean_display = canonical_str
        .strip_prefix("\\\\?\\")
        .unwrap_or(&canonical_str);

    if is_sensitive_app_data_path(&canonical) {
        return Err("Opening internal application data files is blocked for security".to_string());
    }

    // Check executable/script extensions on BOTH files and directory bundles (macOS `.app`/`.workflow`)
    if is_dangerous_executable_path(&canonical) {
        return Err(
            "Direct execution of scripts/executables is blocked for security; use Reveal in Folder instead"
                .to_string(),
        );
    }

    #[cfg(target_os = "windows")]
    {
        return shell_execute_open(clean_display);
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(clean_display)
            .spawn()
            .map_err(|e| format!("Failed to open file: {}", e))?;
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(clean_display)
            .spawn()
            .map_err(|e| format!("Failed to open file: {}", e))?;
        return Ok(());
    }

    #[allow(unreachable_code)]
    Ok(())
}

/// Resolve a Windows `.lnk` shortcut target natively via COM `IShellLinkW` + `IPersistFile`
/// without ever spawning PowerShell.
#[cfg(target_os = "windows")]
pub fn resolve_windows_shortcut_target(path: &Path) -> Option<PathBuf> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{Interface, GUID, PCWSTR};
    use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED, STGM_READ,
    };
    use windows::Win32::UI::Shell::IShellLinkW;

    let ext = path.extension().and_then(|e| e.to_str())?;
    if !ext.eq_ignore_ascii_case("lnk") || !path.exists() {
        return None;
    }

    const CLSID_SHELL_LINK: GUID = GUID::from_u128(0x00021401_0000_0000_C000_000000000046);

    struct ComInitGuard {
        should_uninit: bool,
    }
    impl Drop for ComInitGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let should_uninit = if hr.is_ok() {
        true
    } else if hr == RPC_E_CHANGED_MODE {
        false
    } else {
        return None;
    };
    let _com_guard = ComInitGuard { should_uninit };

    let lnk_wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        let shell_link: IShellLinkW =
            CoCreateInstance(&CLSID_SHELL_LINK, None, CLSCTX_INPROC_SERVER).ok()?;
        let persist: IPersistFile = shell_link.cast().ok()?;
        persist.Load(PCWSTR(lnk_wide.as_ptr()), STGM_READ).ok()?;

        let mut buf = vec![0u16; 32_768];
        shell_link
            .GetPath(&mut buf, std::ptr::null_mut(), 0)
            .ok()?;

        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        if len == 0 {
            return None;
        }
        let target = String::from_utf16_lossy(&buf[..len]).trim().to_string();
        if target.is_empty() {
            None
        } else {
            Some(PathBuf::from(target))
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn resolve_windows_shortcut_target(_path: &Path) -> Option<PathBuf> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_http_urls_and_blocks_dangerous_schemes_and_injection() {
        assert_eq!(
            validate_http_url("https://translate.google.com/?sl=auto&tl=zh-CN&text=hi").unwrap(),
            "https://translate.google.com/?sl=auto&tl=zh-CN&text=hi"
        );
        assert!(validate_http_url("http://example.com/path?a=1&b=2").is_ok());
        assert!(validate_http_url("file:///C:/Windows/win.ini").is_err());
        assert!(validate_http_url("javascript:alert(1)").is_err());
        assert!(validate_http_url("ms-msdt:/id").is_err());
        assert!(validate_http_url("calc.exe").is_err());
        assert!(validate_http_url("https://example.com\ncalc.exe").is_err());
    }

    #[test]
    fn blocks_unc_paths_and_executable_extensions() {
        assert!(is_unc_or_network_path(r"\\attacker\share\payload.exe"));
        assert!(is_unc_or_network_path("//attacker/share/doc.pdf"));
        assert!(!is_unc_or_network_path(r"C:\Users\demo\report.pdf"));

        assert!(is_dangerous_executable_path(Path::new("setup.exe")));
        assert!(is_dangerous_executable_path(Path::new("SCRIPT.PS1")));
        assert!(is_dangerous_executable_path(Path::new("shortcut.lnk")));
        assert!(is_dangerous_executable_path(Path::new("run.bat")));
        assert!(!is_dangerous_executable_path(Path::new("report.pdf")));
        assert!(!is_dangerous_executable_path(Path::new("photo.png")));
    }

    #[test]
    fn enforces_directory_containment() {
        let dir = std::env::temp_dir().join(format!("qollect_contain_{}", uuid::Uuid::new_v4()));
        let outside = std::env::temp_dir().join(format!("qollect_outside_{}.txt", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let inside = dir.join("ok.png");
        std::fs::write(&inside, b"png").unwrap();
        std::fs::write(&outside, b"secret").unwrap();

        assert!(is_path_within_dir(&inside, &dir));
        assert!(!is_path_within_dir(&outside, &dir));

        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_file(&outside);
    }
}
