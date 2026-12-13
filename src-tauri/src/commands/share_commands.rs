use crate::core::clipboard_manager::ClipboardManager;
use crate::repository::config_repo::ConfigRepository;
use crate::share::config::ShareConfig;
use crate::share::service::ShareResult;
use std::sync::Arc;

pub struct ShareState {
    pub config_repo: Arc<ConfigRepository>,
}

impl ShareState {
    pub fn new(config_repo: Arc<ConfigRepository>) -> Self {
        Self { config_repo }
    }
}

#[tauri::command]
pub async fn get_share_config(state: tauri::State<'_, ShareState>) -> Result<ShareConfig, String> {
    let config = state
        .config_repo
        .load_share_config()
        .await
        .map_err(|e| e.to_string())?;
    Ok(config.unwrap_or_default())
}

pub fn validate_share_relay_url(relay: &str) -> Result<(), String> {
    let trimmed = relay.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("Relay URL contains invalid control characters".to_string());
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|_| "Relay URL must be a valid HTTPS URL".to_string())?;
    if parsed.scheme() != "https" || parsed.host().is_none() {
        return Err("Relay URL must use https://".to_string());
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("Relay URL must not contain query parameters or '#' fragments".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Relay URL must not contain embedded credentials".to_string());
    }
    match parsed.host() {
        Some(url::Host::Ipv4(v4)) => {
            if crate::http_client::is_blocked_ipv4(v4) || v4.is_loopback() {
                return Err(
                    "Relay URL cannot target loopback, unspecified, or link-local addresses"
                        .to_string(),
                );
            }
        }
        Some(url::Host::Ipv6(v6)) => {
            if crate::http_client::is_blocked_ipv6(v6)
                || crate::http_client::is_loopback_ip(std::net::IpAddr::V6(v6))
            {
                return Err(
                    "Relay URL cannot target loopback, unspecified, or link-local addresses"
                        .to_string(),
                );
            }
        }
        Some(url::Host::Domain(domain)) => {
            let host = domain.trim_end_matches('.').to_ascii_lowercase();
            if host == "localhost"
                || host.ends_with(".localhost")
                || crate::http_client::is_blocked_metadata_domain(domain)
            {
                return Err("Relay URL cannot target localhost or metadata endpoints".to_string());
            }
        }
        None => {
            return Err("Relay URL must include a host".to_string());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn update_share_config(
    config: ShareConfig,
    state: tauri::State<'_, ShareState>,
) -> Result<String, String> {
    if let Some(ref relay) = config.relay_url {
        validate_share_relay_url(relay)?;
    }
    if config.provider == crate::share::ShareProvider::S3 {
        if let Some(ref s3) = config.s3_config {
            s3.validate().map_err(|e| e.to_string())?;
        }
    }
    state
        .config_repo
        .save_share_config(&config)
        .await
        .map_err(|e| e.to_string())?;
    Ok("ok".into())
}

/// Prepare item data for sharing. Returns LocalQr for short text,
/// or NeedUpload with base64 data for the frontend to upload.
#[tauri::command]
pub async fn get_item_share_data(
    item_id: String,
    _state: tauri::State<'_, ShareState>,
    manager: tauri::State<'_, Arc<ClipboardManager>>,
) -> Result<ShareResult, String> {
    let item = manager
        .get_item_by_id(&item_id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Item not found: {}", item_id))?;

    let (image_bytes, image_ext) = if item.type_ == "image" {
        if let Some(ref paths_str) = item.image_paths {
            let original = if let Ok(paths) = serde_json::from_str::<serde_json::Value>(paths_str) {
                paths
                    .get("original")
                    .or_else(|| paths.get("raw"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .ok_or_else(|| "No original or raw path in image_paths".to_string())?
            } else {
                paths_str.trim().to_string()
            };
            if original.is_empty() {
                return Err("Empty image path".to_string());
            }
            const MAX_RAW_SHARE_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
            let image_dir = manager.image_dir().to_path_buf();
            let original_for_check = original.clone();
            let canonical = tokio::task::spawn_blocking(move || -> Result<std::path::PathBuf, String> {
                let c = crate::core::safe_open::canonicalize_non_unc_path(&original_for_check)?;
                if !crate::core::safe_open::is_path_within_dir(&c, &image_dir) {
                    return Err("Image path outside managed image directory".to_string());
                }
                let meta = std::fs::metadata(&c).map_err(|e| e.to_string())?;
                if !meta.is_file() {
                    return Err("Image target is not a regular file".to_string());
                }
                if meta.len() > MAX_RAW_SHARE_IMAGE_BYTES {
                    return Err("Image exceeds 20MB maximum readable size for sharing".to_string());
                }
                Ok(c)
            })
            .await
            .map_err(|e| format!("Image validation task failed: {}", e))??;
            let bytes = tokio::fs::read(&canonical).await.map_err(|e| e.to_string())?;
            let ext = canonical
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("png")
                .to_string();
            (Some(bytes), Some(ext))
        } else {
            (None, None)
        }
    } else {
        (None, None)
    };

    let item_type = item.type_.clone();
    let item_content = item.content.clone();
    tokio::task::spawn_blocking(move || {
        crate::share::service::prepare_share_data(
            &item_type,
            item_content.as_deref(),
            image_bytes,
            image_ext.as_deref(),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("Share preparation task failed: {}", e))?
}

/// Generate a QR code from arbitrary text. Returns base64 PNG data URL.
#[tauri::command]
pub fn generate_qr(text: String) -> Result<String, String> {
    crate::share::qr_generator::generate_qr_base64(&text).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::validate_share_relay_url;

    #[test]
    fn relay_url_blocks_unspecified_loopback_and_metadata_targets() {
        assert!(validate_share_relay_url("").is_ok());
        assert!(validate_share_relay_url("https://relay.example.com").is_ok());
        assert!(validate_share_relay_url("http://relay.example.com").is_err());
        assert!(validate_share_relay_url("https://0.0.0.0").is_err());
        assert!(validate_share_relay_url("https://[::]").is_err());
        assert!(validate_share_relay_url("https://[::ffff:0.0.0.0]").is_err());
        assert!(validate_share_relay_url("https://127.0.0.1").is_err());
        assert!(validate_share_relay_url("https://[::1]").is_err());
        assert!(validate_share_relay_url("https://169.254.169.254").is_err());
        assert!(validate_share_relay_url("https://[fd00:ec2::254]").is_err());
        assert!(validate_share_relay_url("https://metadata.google.internal").is_err());
    }
}
