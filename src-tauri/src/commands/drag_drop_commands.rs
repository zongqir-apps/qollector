use crate::core::clipboard_manager::ClipboardManager;
use crate::core::models::{ClipboardItem, WindowMetadata};
use base64::Engine;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

fn normalize_unique_paths(raw: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut result = Vec::new();

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let key = if cfg!(target_os = "windows") {
            trimmed.to_ascii_lowercase()
        } else {
            trimmed.to_string()
        };

        if seen.insert(key) {
            result.push(trimmed.to_string());
        }
    }

    result
}

fn is_windows_shortcut(path: &str) -> bool {
    path.to_ascii_lowercase().ends_with(".lnk")
}

fn resolve_shortcut_target(path: &str) -> Option<String> {
    if !is_windows_shortcut(path) {
        return None;
    }
    crate::core::safe_open::resolve_windows_shortcut_target(std::path::Path::new(path))
        .map(|p| p.to_string_lossy().to_string())
}

fn calculate_sha256(input: &str) -> String {
    blake3::hash(input.as_bytes()).to_hex().to_string()
}

#[tauri::command]
pub async fn add_clipboard_item_manual(
    app: AppHandle,
    manager: State<'_, Arc<ClipboardManager>>,
    content_type: String,
    content: String,
    source: Option<String>,
    auto_favorite: Option<bool>,
    dedupe_by_hash: Option<bool>,
) -> Result<String, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("获取应用目录失败: {}", e))?;

    let metadata = WindowMetadata {
        source_app: source.unwrap_or_else(|| "拖拽".to_string()),
        window_title: "".to_string(),
        source_url: None,
        is_self: false,
    };

    let mut item = match content_type.as_str() {
        "text" => {
            ClipboardItem::new_text(content, metadata.clone())
        }
        "file" => {
            let paths = normalize_unique_paths(&content);
            if paths.is_empty() {
                return Err("文件路径为空".to_string());
            }

            let file_names: Vec<String> = paths
                .iter()
                .map(|p| {
                    std::path::Path::new(p)
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or(p)
                        .to_string()
                })
                .collect();

            let summary = if paths.len() == 1 {
                format!("文件: {}", file_names[0])
            } else {
                format!("{} 个文件: {}", paths.len(), file_names.join(", "))
            };

            let content_paths = paths.join("\n");
            let paths_for_shortcuts = paths.clone();
            let (shortcut_targets, resolved_targets) = tokio::task::spawn_blocking(move || {
                let mut shortcut_targets: Vec<Value> = Vec::new();
                let mut resolved_targets: Vec<String> = Vec::with_capacity(paths_for_shortcuts.len());
                for path in &paths_for_shortcuts {
                    if is_windows_shortcut(path) {
                        if let Some(target) = resolve_shortcut_target(path) {
                            shortcut_targets.push(json!({
                                "original": path,
                                "target": target,
                            }));
                            resolved_targets.push(target);
                            continue;
                        }
                    }
                    resolved_targets.push(path.clone());
                }
                (shortcut_targets, resolved_targets)
            })
            .await
            .map_err(|e| format!("快捷方式解析失败: {}", e))?;
            let mut item = ClipboardItem::new_text(summary, metadata.clone());
            item.type_ = "file".to_string();
            item.content = Some(content_paths.clone());
            item.content_hash = calculate_sha256(&content_paths);

            if !shortcut_targets.is_empty() {
                let mut metadata_value =
                    serde_json::to_value(&metadata).unwrap_or_else(|_| json!({}));
                metadata_value["shortcut_targets"] = Value::Array(shortcut_targets);
                item.metadata = Some(metadata_value.to_string());
                item.original_content = Some(resolved_targets.join("\n"));
            }

            item
        }
        "image" => {
            let image_dir = app_dir.join("images");
            let content_b64 = content;
            let (filename, image_paths_json, image_hash) = tokio::task::spawn_blocking(
                move || -> Result<(String, String, String), String> {
                    if content_b64.len() > 70 * 1024 * 1024 {
                        return Err("图片数据超过 50MB 限制".to_string());
                    }
                    let image_data = base64::engine::general_purpose::STANDARD
                        .decode(&content_b64)
                        .map_err(|e| format!("Base64 解码失败: {}", e))?;

                    let img = crate::core::thumbnail::decode_image_bounded_default(&image_data)
                        .map_err(|e| format!("无效的图片数据: {}", e))?;
                    let rgba = img.to_rgba8();
                    let image_hash =
                        ClipboardItem::calculate_rgba_hash(img.width(), img.height(), rgba.as_raw());

                    std::fs::create_dir_all(&image_dir)
                        .map_err(|e| format!("创建图片目录失败: {}", e))?;

                    let timestamp = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map_err(|e| format!("获取时间戳失败: {}", e))?
                        .as_millis();
                    let unique_suffix = &uuid::Uuid::new_v4().simple().to_string()[..8];
                    let filename = format!("{}_{}.png", timestamp, unique_suffix);
                    let thumb_filename = format!("{}_{}_thumb.png", timestamp, unique_suffix);

                    let image_path = image_dir.join(&filename);
                    let thumb_path = image_dir.join(&thumb_filename);

                    img.save_with_format(&image_path, image::ImageFormat::Png)
                        .map_err(|e| format!("保存图片失败: {}", e))?;

                    let thumbnail = crate::core::thumbnail::generate_thumbnail(&img, 300);
                    if let Err(e) = thumbnail.save(&thumb_path) {
                        let _ = std::fs::remove_file(&image_path);
                        return Err(format!("保存缩略图失败: {}", e));
                    }
                    let image_paths_json = json!({
                        "original": image_path.to_string_lossy().to_string(),
                        "thumbnail": thumb_path.to_string_lossy().to_string(),
                    })
                    .to_string();

                    Ok((filename, image_paths_json, image_hash))
                },
            )
            .await
            .map_err(|e| format!("图片处理任务失败: {}", e))??;

            let mut item =
                ClipboardItem::new_text(format!("[Image: {}]", filename), metadata.clone());
            item.type_ = "image".to_string();
            item.image_paths = Some(image_paths_json);
            item.content_hash = image_hash;

            item
        }
        _ => {
            return Err(format!("不支持的内容类型: {}", content_type));
        }
    };

    let want_favorite = auto_favorite.unwrap_or(false);
    if want_favorite {
        item.is_favorite = true;
    }

    if dedupe_by_hash.unwrap_or(false) {
        let save_res = manager.insert_item_dedup_touch(&item).await;
        match save_res {
            Ok(effective_id) => {
                if effective_id != item.id && item.type_ == "image" {
                    cleanup_written_image_json(item.image_paths.as_deref());
                }
                if want_favorite {
                    let _ = manager.set_favorite(&effective_id, true).await;
                }
                let _ = app.emit("clipboard-changed", ());
                return Ok(effective_id);
            }
            Err(e) => {
                if item.type_ == "image" {
                    cleanup_written_image_json(item.image_paths.as_deref());
                }
                return Err(format!("save failed: {}", e));
            }
        }
    }

    if let Err(e) = manager.insert_item(&item).await {
        if item.type_ == "image" {
            cleanup_written_image_json(item.image_paths.as_deref());
        }
        return Err(format!("保存失败: {}", e));
    }
    if want_favorite {
        let _ = manager.set_favorite(&item.id, true).await;
    }
    let _ = app.emit("clipboard-changed", ());

    Ok(item.id)
}

fn cleanup_written_image_json(image_paths: Option<&str>) {
    let Some(raw) = image_paths else {
        return;
    };
    if let Ok(val) = serde_json::from_str::<Value>(raw) {
        for key in ["original", "thumbnail"] {
            if let Some(p) = val[key].as_str() {
                let _ = std::fs::remove_file(p);
            }
        }
    }
}

#[tauri::command]
pub async fn add_image_file(
    app: AppHandle,
    manager: State<'_, Arc<ClipboardManager>>,
    file_path: String,
    dedupe_by_hash: Option<bool>,
    auto_favorite: Option<bool>,
) -> Result<String, String> {
    if crate::core::safe_open::is_unc_or_network_path(&file_path) {
        return Err("不允许直接导入远程 UNC 路径图片".to_string());
    }
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("获取应用目录失败: {}", e))?;
    let metadata = WindowMetadata {
        source_app: "拖拽".to_string(),
        window_title: "".to_string(),
        source_url: None,
        is_self: false,
    };

    let image_dir = app_dir.join("images");
    let path_for_read = file_path.clone();
    let image_dir_for_write = image_dir.clone();

    let (filename, image_paths_json, image_hash) = tokio::task::spawn_blocking(move || -> Result<(String, String, String), String> {
        let canonical = crate::core::safe_open::canonicalize_non_unc_path(&path_for_read)?;
        if crate::core::safe_open::is_sensitive_app_data_path(&canonical) {
            return Err("不允许导入应用内部敏感数据目录中的文件".to_string());
        }
        let meta = std::fs::metadata(&canonical)
            .map_err(|e| format!("读取图片文件失败: {}", e))?;
        if !meta.is_file() {
            return Err("目标路径不是普通文件".to_string());
        }
        if meta.len() > 50 * 1024 * 1024 {
            return Err("图片文件超过 50MB 限制".to_string());
        }
        let image_data = std::fs::read(&canonical)
            .map_err(|e| format!("读取图片文件失败: {}", e))?;
        let img = crate::core::thumbnail::decode_image_bounded_default(&image_data)
            .map_err(|e| format!("文件不是有效的图片格式: {}", e))?;

        let rgba = img.to_rgba8();
        let image_hash =
            ClipboardItem::calculate_rgba_hash(img.width(), img.height(), rgba.as_raw());

        std::fs::create_dir_all(&image_dir_for_write)
            .map_err(|e| format!("创建图片目录失败: {}", e))?;

        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| format!("获取时间戳失败: {}", e))?
            .as_millis();
        let unique_suffix = &uuid::Uuid::new_v4().simple().to_string()[..8];
        let filename = format!("{}_{}.png", timestamp, unique_suffix);
        let thumb_filename = format!("{}_{}_thumb.png", timestamp, unique_suffix);

        let image_path = image_dir_for_write.join(&filename);
        let thumb_path = image_dir_for_write.join(&thumb_filename);

        img.save_with_format(&image_path, image::ImageFormat::Png)
            .map_err(|e| format!("保存图片失败: {}", e))?;

        let thumbnail = crate::core::thumbnail::generate_thumbnail(&img, 300);
        if let Err(e) = thumbnail.save(&thumb_path) {
            let _ = std::fs::remove_file(&image_path);
            return Err(format!("保存缩略图失败: {}", e));
        }

        let image_paths_json = json!({
            "original": image_path.to_string_lossy().to_string(),
            "thumbnail": thumb_path.to_string_lossy().to_string(),
        })
        .to_string();
        Ok((filename, image_paths_json, image_hash))
    })
    .await
    .map_err(|e| format!("处理图片失败: {}", e))??;

    let mut item = ClipboardItem::new_text(format!("[Image: {}]", filename), metadata);
    item.type_ = "image".to_string();
    item.image_paths = Some(image_paths_json);
    item.content_hash = image_hash;
    let want_favorite = auto_favorite.unwrap_or(false);
    if want_favorite {
        item.is_favorite = true;
    }

    if dedupe_by_hash.unwrap_or(false) {
        match manager.insert_item_dedup_touch(&item).await {
            Ok(effective_id) => {
                if effective_id != item.id {
                    cleanup_written_image_json(item.image_paths.as_deref());
                }
                if want_favorite {
                    let _ = manager.set_favorite(&effective_id, true).await;
                }
                let _ = app.emit("clipboard-changed", ());
                return Ok(effective_id);
            }
            Err(e) => {
                cleanup_written_image_json(item.image_paths.as_deref());
                return Err(format!("save failed: {}", e));
            }
        }
    }

    if let Err(e) = manager.insert_item(&item).await {
        cleanup_written_image_json(item.image_paths.as_deref());
        return Err(format!("保存失败: {}", e));
    }
    if want_favorite {
        let _ = manager.set_favorite(&item.id, true).await;
    }
    let _ = app.emit("clipboard-changed", ());

    Ok(item.id)
}
