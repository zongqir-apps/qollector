use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::share::qr_generator::generate_qr_base64;
use crate::share::ShareError;

const LOCAL_QR_TEXT_LIMIT: usize = 450;
// Relay worker enforces a 2 MB JSON payload ceiling; AES-GCM + Base64url expands ~1.34x,
// so 1.4 MB raw binary is the largest payload guaranteed to upload cleanly without HTTP 413.
const MAX_SHARE_FILE_BYTES: u64 = 1_450_000;

fn validate_and_read_share_file(first_path: &str) -> Result<(Vec<u8>, String), ShareError> {
    let canonical_initial = crate::core::safe_open::canonicalize_non_unc_path(first_path)
        .map_err(ShareError::InvalidConfig)?;

    // Resolve .lnk shortcuts safely on Windows and re-validate the resolved target.
    let actual_path = if let Some(target) = resolve_lnk_target(&canonical_initial) {
        let target_str = target.to_string_lossy().to_string();
        crate::core::safe_open::canonicalize_non_unc_path(&target_str)
            .map_err(ShareError::InvalidConfig)?
    } else {
        canonical_initial
    };

    if crate::core::safe_open::is_sensitive_app_data_path(&actual_path) {
        return Err(ShareError::InvalidConfig(
            "Sharing internal application data files is blocked for security".into(),
        ));
    }

    let meta = std::fs::metadata(&actual_path)?;
    if !meta.is_file() {
        return Err(ShareError::InvalidConfig(
            "Share target must be a regular file".into(),
        ));
    }
    if meta.len() > MAX_SHARE_FILE_BYTES {
        return Err(ShareError::InvalidConfig(
            "File exceeds 1.4MB E2EE relay share limit".into(),
        ));
    }

    let bytes = std::fs::read(&actual_path)?;
    let filename = actual_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file")
        .to_string();
    Ok((bytes, filename))
}

/// Resolve a .lnk shortcut to its target path natively on Windows (without PowerShell).
/// Returns None if not a .lnk or resolution fails.
fn resolve_lnk_target(path: &std::path::Path) -> Option<std::path::PathBuf> {
    crate::core::safe_open::resolve_windows_shortcut_target(path)
}

fn should_use_local_qr_for_text(text: &str) -> bool {
    !text.is_empty() && text.len() <= LOCAL_QR_TEXT_LIMIT
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ShareMethod {
    LocalQr,
    NeedUpload,
    CloudUpload,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareResult {
    pub method: ShareMethod,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub qr_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_base64: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub filename: Option<String>,
}

/// Prepare item data for sharing. For short text, returns LocalQr directly.
/// For longer content, returns base64 data + filename for the frontend to upload.
pub fn prepare_share_data(
    content_type: &str,
    content: Option<&str>,
    image_bytes: Option<Vec<u8>>,
    image_ext: Option<&str>,
) -> Result<ShareResult, ShareError> {
    match content_type {
        "text" | "link" | "code" => {
            let text = content.unwrap_or("");
            if text.is_empty() {
                return Err(ShareError::InvalidConfig("No content to share".into()));
            }
            if should_use_local_qr_for_text(text) {
                let qr = generate_qr_base64(text)?;
                return Ok(ShareResult {
                    method: ShareMethod::LocalQr,
                    qr_code: Some(qr),
                    url: None,
                    text: Some(text.to_string()),
                    data_base64: None,
                    filename: None,
                });
            }
            if text.len() as u64 > MAX_SHARE_FILE_BYTES {
                return Err(ShareError::InvalidConfig(
                    "Text content exceeds 1.4MB E2EE relay share limit".into(),
                ));
            }
            let b64 = base64::engine::general_purpose::STANDARD.encode(text.as_bytes());
            Ok(ShareResult {
                method: ShareMethod::NeedUpload,
                qr_code: None,
                url: None,
                text: None,
                data_base64: Some(b64),
                filename: Some("clipboard.txt".into()),
            })
        }
        "image" => {
            let mut bytes =
                image_bytes.ok_or_else(|| ShareError::InvalidConfig("No image data".into()))?;
            let mut ext = image_ext.unwrap_or("png").to_string();
            if bytes.len() as u64 > MAX_SHARE_FILE_BYTES {
                // Downscale / JPEG-compress oversized screenshots so they fit within the 2MB relay cap.
                if let Ok(img) = crate::core::thumbnail::decode_image_bounded_default(&bytes) {
                    let resized = if img.width() > 1920 || img.height() > 1920 {
                        img.thumbnail(1920, 1920)
                    } else {
                        img
                    };
                    let mut out = std::io::Cursor::new(Vec::new());
                    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 80);
                    if resized.to_rgb8().write_with_encoder(encoder).is_ok() {
                        bytes = out.into_inner();
                        ext = "jpg".to_string();
                    }
                }
            }
            if bytes.len() as u64 > MAX_SHARE_FILE_BYTES {
                return Err(ShareError::InvalidConfig(
                    "Image exceeds 1.4MB E2EE relay share limit even after compression".into(),
                ));
            }
            let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
            Ok(ShareResult {
                method: ShareMethod::NeedUpload,
                qr_code: None,
                url: None,
                text: None,
                data_base64: Some(b64),
                filename: Some(format!("clipboard.{}", ext)),
            })
        }
        "file" => {
            let paths_str = content.unwrap_or("");
            if paths_str.is_empty() {
                return Err(ShareError::InvalidConfig("No file paths".into()));
            }
            let first_path = paths_str
                .lines()
                .map(str::trim)
                .find(|line| !line.is_empty())
                .unwrap_or("");
            if first_path.is_empty() {
                return Err(ShareError::InvalidConfig("Empty file path".into()));
            }
            let (bytes, filename) = validate_and_read_share_file(first_path)?;
            let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
            Ok(ShareResult {
                method: ShareMethod::NeedUpload,
                qr_code: None,
                url: None,
                text: None,
                data_base64: Some(b64),
                filename: Some(filename),
            })
        }
        _ => Err(ShareError::InvalidConfig(format!(
            "Unsupported content type: {}",
            content_type
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::should_use_local_qr_for_text;

    #[test]
    fn local_qr_allowed_for_text_within_limit() {
        assert!(should_use_local_qr_for_text("hello world"));
        assert!(should_use_local_qr_for_text("短中文文本"));
    }

    #[test]
    fn local_qr_rejected_when_empty_or_exceeding_limit() {
        assert!(!should_use_local_qr_for_text(""));
        let long_text = "a".repeat(500);
        assert!(!should_use_local_qr_for_text(&long_text));
    }
}
