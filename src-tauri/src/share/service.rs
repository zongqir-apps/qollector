use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::share::qr_generator::generate_qr_base64;
use crate::share::s3_uploader::upload_to_s3;
use crate::share::ShareError;

const LOCAL_QR_TEXT_LIMIT: usize = 450;
const MAX_SHARE_FILE_BYTES: u64 = 25 * 1024 * 1024; // 25 MB share cap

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
            "File exceeds 25MB share limit".into(),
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
            let bytes =
                image_bytes.ok_or_else(|| ShareError::InvalidConfig("No image data".into()))?;
            let ext = image_ext.unwrap_or("png");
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
            let first_path = paths_str.lines().next().unwrap_or("").trim();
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

/// S3 one-shot: read item, upload, generate QR, return result.
pub async fn share_via_s3(
    content_type: &str,
    content: Option<&str>,
    image_bytes: Option<Vec<u8>>,
    image_ext: Option<&str>,
    s3_config: &crate::share::config::S3Config,
) -> Result<ShareResult, ShareError> {
    // For short text, still do local QR
    if matches!(content_type, "text" | "link" | "code") {
        let text = content.unwrap_or("");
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
    }

    let (bytes, filename) = match content_type {
        "text" | "link" | "code" => {
            let text = content.unwrap_or("");
            if text.is_empty() {
                return Err(ShareError::InvalidConfig("No content to share".into()));
            }
            (text.as_bytes().to_vec(), "clipboard.txt".to_string())
        }
        "image" => {
            let bytes =
                image_bytes.ok_or_else(|| ShareError::InvalidConfig("No image data".into()))?;
            let ext = image_ext.unwrap_or("png");
            (bytes, format!("clipboard.{}", ext))
        }
        "file" => {
            let paths_str = content.unwrap_or("");
            let first_path = paths_str.lines().next().unwrap_or("").trim().to_string();
            if first_path.is_empty() {
                return Err(ShareError::InvalidConfig("No file paths".into()));
            }
            tokio::task::spawn_blocking(move || validate_and_read_share_file(&first_path))
                .await
                .map_err(|e| ShareError::InvalidConfig(format!("Share file task failed: {}", e)))??
        }
        _ => {
            return Err(ShareError::InvalidConfig(format!(
                "Unsupported content type: {}",
                content_type
            )));
        }
    };

    s3_config.validate().map_err(ShareError::InvalidConfig)?;
    let url = upload_to_s3(&bytes, &filename, s3_config).await?;
    let qr = generate_qr_base64(&url)?;
    Ok(ShareResult {
        method: ShareMethod::CloudUpload,
        qr_code: Some(qr),
        url: Some(url),
        text: None,
        data_base64: None,
        filename: None,
    })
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
