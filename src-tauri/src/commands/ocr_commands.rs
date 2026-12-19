use crate::core::clipboard_manager::ClipboardManager;
use crate::ocr::{OcrConfig, OcrService};
use crate::repository::config_repo::ConfigRepository;
use parking_lot::Mutex;
use std::sync::Arc;
use tauri::State;

pub struct OcrState {
    pub service: Arc<Mutex<Option<OcrService>>>,
    pub config_repo: Arc<ConfigRepository>,
}

impl OcrState {
    pub fn new(config_repo: Arc<ConfigRepository>) -> Self {
        Self {
            service: Arc::new(Mutex::new(None)),
            config_repo,
        }
    }
}

#[tauri::command]
pub async fn get_ocr_config(state: State<'_, OcrState>) -> Result<OcrConfig, String> {
    println!("获取 OCR 配置");
    let in_memory_config = {
        let service_guard = state.service.lock();
        service_guard
            .as_ref()
            .map(|service| service.get_config().clone())
    };

    if let Some(config) = in_memory_config {
        println!("返回已保存的配置: {:?}", config.current_provider);
        return Ok(config);
    }

    match state.config_repo.load_ocr_config().await {
        Ok(Some(config)) => {
            println!("OCR 服务未初始化，返回数据库配置");
            println!("  provider: {:?}", config.current_provider);
            Ok(config)
        }
        Ok(None) => {
            println!("未找到 OCR 配置，返回默认配置");
            Ok(OcrConfig::default())
        }
        Err(e) => Err(format!("加载 OCR 配置失败: {}", e)),
    }
}

#[tauri::command]
pub async fn update_ocr_config(
    config: OcrConfig,
    state: State<'_, OcrState>,
    manager: State<'_, Arc<ClipboardManager>>,
) -> Result<String, String> {
    println!("收到 OCR 配置更新请求:");
    println!("  enabled: {}", config.enabled);
    println!("  provider: {:?}", config.current_provider);
    println!("  language: {}", config.language);
    println!("  auto_ocr: {}", config.auto_ocr);

    // Construct and validate the new OCR service BEFORE mutating active state so an invalid
    // configuration never wipes out the currently working OCR service.
    let new_service = OcrService::new(config.clone())
        .map_err(|e| format!("Failed to update OCR config: {}", e))?;

    // Persist before swapping active state or revert cleanly on DB error.
    state
        .config_repo
        .save_ocr_config(&config)
        .await
        .map_err(|e| format!("保存配置失败: {}", e))?;

    *state.service.lock() = Some(new_service.clone());
    manager.update_ocr_service(Some(new_service));

    println!("OCR 配置更新成功");
    Ok("OCR config updated".to_string())
}

const MAX_OCR_IMAGE_BYTES: u64 = 32 * 1024 * 1024;

fn validate_managed_ocr_image_path(
    image_path: &str,
    image_dir: &std::path::Path,
) -> Result<String, String> {
    let canonical = crate::core::safe_open::canonicalize_non_unc_path(image_path)?;
    if !crate::core::safe_open::is_path_within_dir(&canonical, image_dir) {
        return Err("OCR image path must reside inside managed image directory".to_string());
    }
    let meta = std::fs::metadata(&canonical)
        .map_err(|e| format!("Failed to inspect OCR image file: {}", e))?;
    if !meta.is_file() {
        return Err("OCR target is not a regular file".to_string());
    }
    if meta.len() > MAX_OCR_IMAGE_BYTES {
        return Err("OCR image exceeds 32MB size limit".to_string());
    }
    let canonical_str = canonical.to_string_lossy();
    let clean = canonical_str
        .strip_prefix("\\\\?\\")
        .unwrap_or(&canonical_str)
        .to_string();
    Ok(clean)
}

#[tauri::command]
pub async fn recognize_and_update(
    item_id: String,
    image_path: String,
    state: State<'_, OcrState>,
    manager: State<'_, Arc<ClipboardManager>>,
) -> Result<String, String> {
    let image_dir = manager.image_dir().to_path_buf();
    let safe_path = tokio::task::spawn_blocking(move || {
        validate_managed_ocr_image_path(&image_path, &image_dir)
    })
    .await
    .map_err(|e| format!("OCR path validation failed: {}", e))??;

    // Lazily initialize OCR service on first actual recognition request.
    let service_opt = crate::ocr::ensure_ocr_service_ready(&state.service, &state.config_repo, false).await?;

    let ocr_text = if let Some(service) = service_opt {
        let result = service
            .recognize(&safe_path)
            .await
            .map_err(|e| format!("OCR recognition failed: {}", e))?;
        result.text
    } else {
        return Err("OCR service is disabled or not initialized".to_string());
    };

    // 更新数据库
    manager
        .update_ocr_text(&item_id, &ocr_text)
        .await
        .map_err(|e| format!("Failed to update OCR text: {}", e))?;

    Ok(ocr_text)
}

#[tauri::command]
pub async fn test_ocr_config(config: OcrConfig) -> Result<bool, String> {
    let service = OcrService::new(config).map_err(|e| e.to_string())?;
    service.test_connection().await.map_err(|e| e.to_string())?;
    Ok(true)
}
