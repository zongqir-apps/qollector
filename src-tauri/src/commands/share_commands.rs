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

#[tauri::command]
pub async fn update_share_config(
    config: ShareConfig,
    state: tauri::State<'_, ShareState>,
) -> Result<String, String> {
    if let Some(ref relay) = config.relay_url {
        let trimmed = relay.trim();
        if !trimmed.is_empty() {
            let parsed = url::Url::parse(trimmed)
                .map_err(|_| "Relay URL must be a valid HTTPS URL".to_string())?;
            if parsed.scheme() != "https" || parsed.host().is_none() {
                return Err("Relay URL must use https://".to_string());
            }
        }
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
            if !crate::core::safe_open::is_path_within_dir(
                std::path::Path::new(&original),
                manager.image_dir(),
            ) {
                return Err("Image path outside managed image directory".to_string());
            }
            let bytes = tokio::fs::read(&original).await.map_err(|e| e.to_string())?;
            let ext = std::path::Path::new(&original)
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
