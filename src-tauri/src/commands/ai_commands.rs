use crate::ai::{AIConfig, AIProvider, AIService};
use crate::core::clipboard_manager::ClipboardManager;
use crate::repository::config_repo::ConfigRepository;
use parking_lot::Mutex;
use std::sync::Arc;
use tauri::State;

pub struct AIState {
    pub config: Arc<Mutex<AIConfig>>,
    pub config_repo: Arc<ConfigRepository>,
}

#[tauri::command]
pub async fn get_ai_config(state: State<'_, AIState>) -> Result<AIConfig, String> {
    let config = state.config.lock();
    Ok(config.clone())
}

#[tauri::command]
pub async fn update_ai_config(
    state: State<'_, AIState>,
    manager: State<'_, Arc<ClipboardManager>>,
    config: AIConfig,
) -> Result<(), String> {
    if let AIProvider::Custom { ref base_url, .. } = config.current_provider {
        if !base_url.trim().is_empty() {
            crate::ai::validate_ai_base_url(base_url).map_err(|e| e.to_string())?;
        }
    }
    // 先持久化到数据库，成功后再同步更新内存配置，避免持久化失败导致内存与磁盘漂移
    state
        .config_repo
        .save_ai_config(&config)
        .await
        .map_err(|e| format!("保存配置失败: {}", e))?;

    {
        let mut current_config = state.config.lock();
        *current_config = config.clone();
    }

    // 同步更新 ClipboardManager 中的配置
    manager.update_ai_config(config);

    Ok(())
}

#[tauri::command]
pub async fn generate_ai_tags(
    state: State<'_, AIState>,
    content: String,
) -> Result<(Vec<String>, Option<String>, Option<String>, Vec<String>), String> {
    let config = state.config.lock().clone();

    if !config.enabled {
        return Err("AI is not enabled".to_string());
    }
    if config.get_current_api_key().is_empty() {
        return Err("AI API key is not configured".to_string());
    }

    let language = state
        .config_repo
        .load_general_config()
        .await
        .ok()
        .flatten()
        .map(|c| c.language)
        .unwrap_or_else(|| "zh-CN".to_string());

    let service = AIService::new(config);
    service
        .generate_tags(&content, &language)
        .await
        .map_err(|e| {
            eprintln!("AI tag generation failed: {}", e);
            e.to_string()
        })
}

#[tauri::command]
pub async fn test_ai_connection(
    _state: State<'_, AIState>,
    config: AIConfig,
) -> Result<bool, String> {
    let service = AIService::new(config);
    match service.test_connection().await {
        Ok(()) => Ok(true),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn get_ai_models(provider: String) -> Result<Vec<String>, String> {
    let ai_provider = match provider.as_str() {
        "SiliconFlow" => AIProvider::SiliconFlow,
        "Volcano" => AIProvider::Volcano,
        "Alibaba" => AIProvider::Alibaba,
        "OpenAI" => AIProvider::OpenAI,
        "Gemini" => AIProvider::Gemini,
        "Custom" => AIProvider::Custom {
            name: "Custom".to_string(),
            base_url: "".to_string(),
        },
        _ => return Err("Unknown provider".to_string()),
    };

    Ok(ai_provider.available_models())
}

#[tauri::command]
pub fn get_default_ai_model(provider: String) -> Result<String, String> {
    let ai_provider = match provider.as_str() {
        "SiliconFlow" => AIProvider::SiliconFlow,
        "Volcano" => AIProvider::Volcano,
        "Alibaba" => AIProvider::Alibaba,
        "OpenAI" => AIProvider::OpenAI,
        "Gemini" => AIProvider::Gemini,
        "Custom" => AIProvider::Custom {
            name: "Custom".to_string(),
            base_url: "".to_string(),
        },
        _ => return Err("Unknown provider".to_string()),
    };

    Ok(ai_provider.default_model())
}

#[tauri::command]
pub async fn fetch_remote_models(base_url: String, api_key: String) -> Result<Vec<String>, String> {
    crate::ai::fetch_models(&base_url, &api_key)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn generate_timeline_summary(
    state: State<'_, AIState>,
    items: Vec<crate::core::models::ClipboardItem>,
) -> Result<String, String> {
    let config = state.config.lock().clone();

    if !config.enabled {
        return Err("AI feature is disabled".to_string());
    }

    if config.get_current_api_key().is_empty() {
        return Err("AI not configured".to_string());
    }

    let language = state
        .config_repo
        .load_general_config()
        .await
        .ok()
        .flatten()
        .map(|c| c.language)
        .unwrap_or_else(|| "zh-CN".to_string());

    let service = AIService::new(config);
    service
        .generate_timeline_summary(&items, &language)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn translate_clipboard_item(
    state: State<'_, AIState>,
    manager: State<'_, Arc<ClipboardManager>>,
    item_id: String,
    target_lang: Option<String>,
) -> Result<String, String> {
    let config = state.config.lock().clone();
    if !config.enabled || config.get_current_api_key().is_empty() {
        return Err("AI is not configured or enabled".to_string());
    }

    let item = manager
        .get_item_by_id(&item_id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Item not found".to_string())?;

    let content = if item.type_ == "image" {
        item.ocr_text.as_deref()
    } else {
        item.content.as_deref()
    }
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .ok_or_else(|| "Item has no translatable text".to_string())?;

    let target = target_lang
        .as_deref()
        .unwrap_or(config.auto_translate_target_lang.as_str());
    let configured_source = config.auto_translate_source_lang.as_str();
    // When the caller explicitly picks a target language, or when the configured auto-translate
    // source matches the requested target, auto-detect source language instead of forcing
    // a nonsensical same-language translation (e.g. English -> English).
    let source = if target_lang.is_some()
        || crate::core::translation_guard::normalize_lang(configured_source)
            == crate::core::translation_guard::normalize_lang(target)
    {
        "auto"
    } else {
        configured_source
    };

    let service = AIService::new(config.clone());
    let translated = service
        .translate_text(content, source, target)
        .await
        .map_err(|e| e.to_string())?;

    // Re-read the latest item metadata after the network call so concurrent updates
    // (tags, link preview, notes, share cache) are never clobbered by a lost update.
    let latest_metadata = manager
        .get_item_by_id(&item_id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Item was deleted during translation".to_string())?
        .metadata;

    if let Some(next_metadata) = ClipboardManager::merge_translation_metadata(
        latest_metadata.as_deref(),
        source,
        target,
        &translated,
        &config.get_current_model(),
    ) {
        manager
            .update_metadata(&item_id, &next_metadata)
            .await
            .map_err(|e| e.to_string())?;
    }

    Ok(translated)
}
