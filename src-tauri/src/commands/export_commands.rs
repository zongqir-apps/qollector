use crate::core::clipboard_manager::ClipboardManager;
use crate::core::models::{ClipboardItem, Workbench};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::io::{Cursor, Read, Write};
use std::sync::Arc;
use tauri::State;

const MAGIC_V1: &[u8; 8] = b"QOLLECT\0";
const MAGIC_V2: &[u8; 8] = b"QOLLEC2\0";
const MAX_IMPORT_ARCHIVE_BYTES: u64 = 256 * 1024 * 1024;
const MAX_IMPORT_JSON_BYTES: u64 = 64 * 1024 * 1024;
const MAX_IMPORT_IMAGE_BYTES: u64 = 32 * 1024 * 1024;
const MAX_IMPORT_TOTAL_UNCOMPRESSED_BYTES: u64 = 512 * 1024 * 1024;
const MAX_IMPORT_ENTRIES: usize = 50_000;

/// Validate that a zip image entry path is strictly `images/<single-normal-filename>` with no
/// traversal (`..`), nested separators, or drive prefixes (Zip Slip guard).
fn safe_zip_image_filename(entry_name: &str) -> Option<String> {
    if !entry_name.starts_with("images/") || entry_name.contains('\\') || entry_name.contains('\0') {
        return None;
    }
    let rel = &entry_name["images/".len()..];
    if rel.is_empty() || rel.contains('/') || rel == "." || rel == ".." {
        return None;
    }
    let mut comps = std::path::Path::new(rel).components();
    match (comps.next(), comps.next()) {
        (Some(std::path::Component::Normal(os_name)), None) => {
            let name = os_name.to_str()?;
            if name.is_empty() || name.starts_with('.') {
                None
            } else {
                Some(name.to_string())
            }
        }
        _ => None,
    }
}

fn read_bounded_bytes<R: Read>(reader: R, max_bytes: u64, label: &str) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    reader
        .take(max_bytes + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取 {} 失败: {}", label, e))?;
    if buf.len() as u64 > max_bytes {
        return Err(format!("{} 超出安全体积上限 ({} bytes)", label, max_bytes));
    }
    Ok(buf)
}

#[derive(Serialize, Deserialize)]
struct ExportData {
    version: u32,
    exported_at: String,
    app_version: String,
    #[serde(default)]
    workbenches: Vec<Workbench>,
    items: Vec<ExportItem>,
}

#[derive(Serialize, Deserialize)]
struct ExportItem {
    id: String,
    #[serde(rename = "type")]
    type_: String,
    content: Option<String>,
    content_hash: String,
    image_paths: Option<String>,
    ocr_text: Option<String>,
    #[serde(default)]
    code_language: Option<String>,
    tags: Option<String>,
    user_note: Option<String>,
    metadata: Option<String>,
    is_pinned: bool,
    is_favorite: bool,
    #[serde(default)]
    pinned_at: Option<i64>,
    #[serde(default)]
    pin_order: Option<i64>,
    #[serde(default)]
    favorite_order: Option<i64>,
    #[serde(default)]
    workbench_id: Option<String>,
    created_at: i64,
    updated_at: i64,
    #[serde(default)]
    raw_formats: Option<Vec<ExportRawFormat>>,
}

#[derive(Serialize, Deserialize)]
struct ExportRawFormat {
    mime_type: String,
    data: String, // base64-encoded (already zstd-compressed in DB, but decompressed here)
}

#[derive(Serialize)]
pub struct ImportResult {
    pub total: usize,
    pub imported: usize,
    pub skipped: usize,
}

impl From<&ClipboardItem> for ExportItem {
    fn from(item: &ClipboardItem) -> Self {
        Self {
            id: item.id.clone(),
            type_: item.type_.clone(),
            content: item.content.clone(),
            content_hash: item.content_hash.clone(),
            image_paths: item.image_paths.clone(),
            ocr_text: item.ocr_text.clone(),
            code_language: item.code_language.clone(),
            tags: item.tags.clone(),
            user_note: item.user_note.clone(),
            metadata: crate::core::models::scrub_sensitive_metadata(item.metadata.as_deref()),
            is_pinned: item.is_pinned,
            is_favorite: item.is_favorite,
            pinned_at: item.pinned_at,
            pin_order: item.pin_order,
            favorite_order: item.favorite_order,
            workbench_id: item.workbench_id.clone(),
            created_at: item.created_at,
            updated_at: item.updated_at,
            raw_formats: None,
        }
    }
}

fn derive_export_key_v2(password: &str, salt: &[u8; 16]) -> Result<[u8; 32], String> {
    let mut key = [0u8; 32];
    argon2::Argon2::default()
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("key derivation failed: {}", e))?;
    Ok(key)
}

fn encrypt_data(data: &[u8], password: &str) -> Result<Vec<u8>, String> {
    use aes_gcm::aead::rand_core::RngCore;
    use aes_gcm::aead::OsRng;
    use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit};

    let mut salt = [0u8; 16];
    OsRng.fill_bytes(&mut salt);
    let key_bytes = derive_export_key_v2(password, &salt)?;

    let cipher = Aes256Gcm::new_from_slice(&key_bytes)
        .map_err(|e| format!("encrypt init failed: {}", e))?;

    // 生成随机 96-bit nonce
    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = aes_gcm::Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, data)
        .map_err(|e| format!("加密失败: {}", e))?;

    // 输出: MAGIC_V2(8) + salt(16) + nonce(12) + ciphertext
    let mut output = Vec::with_capacity(8 + 16 + 12 + ciphertext.len());
    output.extend_from_slice(MAGIC_V2);
    output.extend_from_slice(&salt);
    output.extend_from_slice(&nonce_bytes);
    output.extend_from_slice(&ciphertext);
    Ok(output)
}

fn decrypt_data(data: &[u8], password: &str) -> Result<Vec<u8>, String> {
    use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit};

    if data.len() >= 36 && &data[..8] == MAGIC_V2 {
        let mut salt = [0u8; 16];
        salt.copy_from_slice(&data[8..24]);
        let key_bytes = derive_export_key_v2(password, &salt)?;
        let cipher = Aes256Gcm::new_from_slice(&key_bytes)
            .map_err(|e| format!("decrypt init failed: {}", e))?;
        let nonce = aes_gcm::Nonce::from_slice(&data[24..36]);
        let ciphertext = &data[36..];
        return cipher
            .decrypt(nonce, ciphertext)
            .map_err(|_| "解密失败，密码可能不正确".to_string());
    }

    if data.len() >= 20 && &data[..8] == MAGIC_V1 {
        let key_bytes = blake3::hash(password.as_bytes());
        let cipher = Aes256Gcm::new_from_slice(key_bytes.as_bytes())
            .map_err(|e| format!("decrypt init failed: {}", e))?;
        let nonce = aes_gcm::Nonce::from_slice(&data[8..20]);
        let ciphertext = &data[20..];
        return cipher
            .decrypt(nonce, ciphertext)
            .map_err(|_| "解密失败，密码可能不正确".to_string());
    }

    Err("not a valid Qollect encrypted file".to_string())
}

fn is_encrypted(data: &[u8]) -> bool {
    data.len() >= 8 && (&data[..8] == MAGIC_V2 || &data[..8] == MAGIC_V1)
}

fn write_export_zip<W: Write + std::io::Seek>(
    writer: W,
    items: Vec<ClipboardItem>,
    workbenches: Vec<Workbench>,
    mut raw_formats_map: std::collections::HashMap<String, Vec<(String, Vec<u8>)>>,
    image_dir: &std::path::Path,
    include_images: bool,
) -> Result<W, String> {
    let mut zip = zip::ZipWriter::new(writer);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let b64 = base64::engine::general_purpose::STANDARD;

    let mut export_items: Vec<ExportItem> = Vec::with_capacity(items.len());
    for item in &items {
        if !include_images && item.type_ == "image" {
            // Never export broken ghost image items when images are excluded;
            // importing them would occupy content_hash and block future image restores.
            continue;
        }

        let mut ei = ExportItem::from(item);

        if include_images && item.type_ == "image" {
            let mut packed_image = false;
            if let Some(ref paths_str) = item.image_paths {
                if let Ok(paths) = serde_json::from_str::<serde_json::Value>(paths_str) {
                    let original = paths
                        .get("original")
                        .or_else(|| paths.get("raw"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    if !original.is_empty()
                        && crate::core::safe_open::is_path_within_dir(
                            std::path::Path::new(original),
                            image_dir,
                        )
                    {
                        if let Ok(img_data) = std::fs::read(original) {
                            let filename = std::path::Path::new(original)
                                .file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or("unknown.png");
                            let zip_path = format!("images/{}", filename);
                            zip.start_file(&zip_path, options)
                                .map_err(|e| format!("创建图片 zip 条目失败: {}", e))?;
                            zip.write_all(&img_data)
                                .map_err(|e| format!("写入图片到 zip 失败: {}", e))?;

                            let mut new_paths = serde_json::Map::new();
                            new_paths.insert(
                                "original".to_string(),
                                serde_json::Value::String(zip_path.clone()),
                            );

                            if let Some(thumb) = paths
                                .get("thumbnail")
                                .or_else(|| paths.get("thumb"))
                                .and_then(|v| v.as_str())
                            {
                                if !thumb.is_empty()
                                    && crate::core::safe_open::is_path_within_dir(
                                        std::path::Path::new(thumb),
                                        image_dir,
                                    )
                                {
                                    if let Ok(thumb_data) = std::fs::read(thumb) {
                                        let thumb_name = std::path::Path::new(thumb)
                                            .file_name()
                                            .and_then(|n| n.to_str())
                                            .unwrap_or("unknown_thumb.png");
                                        let thumb_zip = format!("images/{}", thumb_name);
                                        zip.start_file(&thumb_zip, options).map_err(|e| {
                                            format!("创建缩略图 zip 条目失败: {}", e)
                                        })?;
                                        zip.write_all(&thumb_data).map_err(|e| {
                                            format!("写入缩略图到 zip 失败: {}", e)
                                        })?;
                                        new_paths.insert(
                                            "thumbnail".to_string(),
                                            serde_json::Value::String(thumb_zip),
                                        );
                                    }
                                }
                            }
                            ei.image_paths =
                                Some(serde_json::Value::Object(new_paths).to_string());
                            packed_image = true;
                        }
                    }
                }
            }
            if !packed_image {
                // Missing or unreadable source image: skip instead of leaking local absolute paths.
                continue;
            }
        }

        if item.type_ == "text" || item.type_ == "link" {
            if let Some(formats) = raw_formats_map.remove(&item.id) {
                if !formats.is_empty() {
                    ei.raw_formats = Some(
                        formats
                            .into_iter()
                            .map(|(mime_type, data)| ExportRawFormat {
                                mime_type,
                                data: b64.encode(&data),
                            })
                            .collect(),
                    );
                }
            }
        }

        export_items.push(ei);
    }

    let export_data = ExportData {
        version: 2,
        exported_at: chrono::Utc::now().to_rfc3339(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        workbenches,
        items: export_items,
    };

    let json =
        serde_json::to_string_pretty(&export_data).map_err(|e| format!("序列化失败: {}", e))?;

    zip.start_file("data.json", options)
        .map_err(|e| format!("创建 zip 条目失败: {}", e))?;
    zip.write_all(json.as_bytes())
        .map_err(|e| format!("写入 zip 失败: {}", e))?;

    zip.finish().map_err(|e| format!("完成 zip 失败: {}", e))
}

#[tauri::command]
pub async fn export_data(
    manager: State<'_, Arc<ClipboardManager>>,
    include_images: bool,
    password: Option<String>,
) -> Result<String, String> {
    // 弹出保存对话框
    let default_ext = if password.is_some() { "qollect" } else { "zip" };
    let filter_name = if password.is_some() {
        "Qollect Encrypted"
    } else {
        "ZIP Archive"
    };

    let save_path = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_file_name(&format!("qollect_export.{}", default_ext))
            .add_filter(filter_name, &[default_ext])
            .save_file()
    })
    .await
    .map_err(|e| format!("打开保存对话框失败: {}", e))?
    .ok_or_else(|| "CANCELLED".to_string())?;

    // 查询所有未删除条目与批量原始富文本格式（单次查询替代 N+1 查询）
    let items = manager
        .get_all_items()
        .await
        .map_err(|e| format!("查询数据失败: {}", e))?;
    let workbenches = manager.get_workbenches().await.unwrap_or_default();
    let raw_formats_map = manager
        .get_all_raw_formats_map()
        .await
        .unwrap_or_default();

    // 将图片读取、ZIP 压缩、Argon2id 加密和落盘全部卸载到 blocking 线程，避免阻塞 Tokio worker
    let image_dir = manager.image_dir().to_path_buf();
    let save_path_for_io = save_path.clone();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        if let Some(ref pwd) = password {
            let mut zip_buf = Vec::new();
            let _ = write_export_zip(
                Cursor::new(&mut zip_buf),
                items,
                workbenches,
                raw_formats_map,
                &image_dir,
                include_images,
            )?;
            let final_data = encrypt_data(&zip_buf, pwd)?;
            drop(zip_buf);
            std::fs::write(&save_path_for_io, &final_data)
                .map_err(|e| format!("写入文件失败: {}", e))
        } else {
            let file = std::fs::File::create(&save_path_for_io)
                .map_err(|e| format!("创建导出文件失败: {}", e))?;
            let writer = std::io::BufWriter::new(file);
            let mut finished = write_export_zip(
                writer,
                items,
                workbenches,
                raw_formats_map,
                &image_dir,
                include_images,
            )?;
            finished
                .flush()
                .map_err(|e| format!("刷新导出文件失败: {}", e))
        }
    })
    .await
    .map_err(|e| format!("导出写入任务失败: {}", e))??;

    Ok(save_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn import_data(
    manager: State<'_, Arc<ClipboardManager>>,
    password: Option<String>,
    file_path: Option<String>,
) -> Result<ImportResult, String> {
    // 如果提供了路径（重试时），直接使用；否则弹出文件选择对话框
    let file_path = if let Some(p) = file_path {
        std::path::PathBuf::from(p)
    } else {
        tokio::task::spawn_blocking(|| {
            rfd::FileDialog::new()
                .add_filter("Qollect Files", &["zip", "qollect"])
                .pick_file()
        })
        .await
        .map_err(|e| format!("打开文件对话框失败: {}", e))?
        .ok_or_else(|| "CANCELLED".to_string())?
    };

    let file_path_for_io = file_path.clone();
    let password_for_io = password.clone();
    // Run file reading, decryption, ZIP decompression, and JSON parsing entirely off the Tokio
    // async worker threads so large archives never stall IPC or clipboard monitoring.
    let (export_data, archive_images) = tokio::task::spawn_blocking(
        move || -> Result<(ExportData, std::collections::HashMap<String, (String, Vec<u8>)>), String> {
            let path_str = file_path_for_io.to_string_lossy().to_string();
            let canonical = crate::core::safe_open::canonicalize_non_unc_path(&path_str)?;
            let file_meta = std::fs::metadata(&canonical)
                .map_err(|e| format!("读取文件信息失败: {}", e))?;
            if !file_meta.is_file() {
                return Err("导入目标必须是普通文件".to_string());
            }
            if file_meta.len() > MAX_IMPORT_ARCHIVE_BYTES {
                return Err("导入文件超过 256MB 安全上限".to_string());
            }
            let raw_data =
                std::fs::read(&canonical).map_err(|e| format!("读取文件失败: {}", e))?;

            // 检测是否加密
            let zip_data = if is_encrypted(&raw_data) {
                let pwd = password_for_io
                    .as_deref()
                    .ok_or_else(|| format!("ENCRYPTED:{}", file_path_for_io.to_string_lossy()))?;
                decrypt_data(&raw_data, pwd)?
            } else {
                raw_data
            };

            // 解压 zip（防 Zip Slip & Zip Bomb）
            let cursor = Cursor::new(zip_data);
            let mut archive =
                zip::ZipArchive::new(cursor).map_err(|e| format!("解压失败: {}", e))?;
            if archive.len() > MAX_IMPORT_ENTRIES {
                return Err("导入归档条目数量超出安全上限".to_string());
            }

            let mut total_uncompressed: u64 = 0;

            // 读取 data.json
            let export_data: ExportData = {
                let json_file = archive
                    .by_name("data.json")
                    .map_err(|_| "zip 中未找到 data.json".to_string())?;
                let json_bytes = read_bounded_bytes(json_file, MAX_IMPORT_JSON_BYTES, "data.json")?;
                total_uncompressed = total_uncompressed.saturating_add(json_bytes.len() as u64);
                let json_str = String::from_utf8(json_bytes)
                    .map_err(|e| format!("data.json 非有效 UTF-8: {}", e))?;
                serde_json::from_str(&json_str)
                    .map_err(|e| format!("解析 data.json 失败: {}", e))?
            };

            // 先安全解析并缓存归档内的图片字节（不提前写入，避免跳过重复项造成孤儿文件与路径穿越）
            let mut archive_images: std::collections::HashMap<String, (String, Vec<u8>)> =
                std::collections::HashMap::new();
            for i in 0..archive.len() {
                let entry = archive
                    .by_index(i)
                    .map_err(|e| format!("读取 zip 条目失败: {}", e))?;
                let name = entry.name().to_string();
                if !name.starts_with("images/") {
                    continue;
                }
                // Validate enclosed_name before skipping directory entries (`images/`) so re-zipped
                // standard archives import cleanly while Zip Slip paths are still rejected.
                if entry.enclosed_name().is_none() {
                    return Err(format!("归档包含非法路径条目: {}", name));
                }
                if entry.is_dir() {
                    continue;
                }
                let Some(safe_name) = safe_zip_image_filename(&name) else {
                    return Err(format!("归档图片路径不合法: {}", name));
                };
                let buf = read_bounded_bytes(entry, MAX_IMPORT_IMAGE_BYTES, &safe_name)?;
                total_uncompressed = total_uncompressed.saturating_add(buf.len() as u64);
                if total_uncompressed > MAX_IMPORT_TOTAL_UNCOMPRESSED_BYTES {
                    return Err("导入归档解压总大小超出 512MB 安全上限".to_string());
                }
                archive_images.insert(name, (safe_name, buf));
            }

            Ok((export_data, archive_images))
        },
    )
    .await
    .map_err(|e| format!("导入读取任务失败: {}", e))??;

    let image_dir = manager.image_dir().to_path_buf();
    tokio::fs::create_dir_all(&image_dir)
        .await
        .map_err(|e| format!("创建图片目录失败: {}", e))?;

    let local_default_wb_id = manager
        .ensure_default_workbench_id()
        .await
        .map_err(|e| format!("初始化默认工作台失败: {}", e))?;
    let mut workbench_id_remap: std::collections::HashMap<String, String> =
        std::collections::HashMap::new();
    for wb in &export_data.workbenches {
        match manager.import_workbench(wb).await {
            Ok(mapped_id) => {
                workbench_id_remap.insert(wb.id.clone(), mapped_id);
            }
            Err(e) => {
                eprintln!("导入工作台失败 ({}): {}", wb.id, e);
            }
        }
    }

    let total = export_data.items.len();
    let mut imported = 0usize;
    let mut skipped = 0usize;

    for ei in &export_data.items {
        // Never persist untrusted external paths from data.json; only resolve images extracted
        // from this archive into `image_dir` with fresh collision-free filenames.
        let mut written_files: Vec<std::path::PathBuf> = Vec::new();
        let image_paths = if ei.type_ == "image" {
            let mut resolved = serde_json::Map::new();
            if let Some(ref paths_str) = ei.image_paths {
                if let Ok(paths) = serde_json::from_str::<serde_json::Value>(paths_str) {
                    for key in ["original", "thumbnail"] {
                        if let Some(zip_key) = paths[key].as_str() {
                            if let Some((safe_name, bytes)) = archive_images.get(zip_key) {
                                let ext = std::path::Path::new(safe_name)
                                    .extension()
                                    .and_then(|e| e.to_str())
                                    .filter(|e| {
                                        matches!(
                                            e.to_ascii_lowercase().as_str(),
                                            "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp"
                                        )
                                    })
                                    .unwrap_or("png");
                                let dest_name = format!(
                                    "imp_{}.{}",
                                    uuid::Uuid::new_v4().simple(),
                                    ext
                                );
                                let dest = image_dir.join(&dest_name);
                                tokio::fs::write(&dest, bytes)
                                    .await
                                    .map_err(|e| format!("写入图片失败: {}", e))?;
                                written_files.push(dest.clone());
                                resolved.insert(
                                    key.to_string(),
                                    serde_json::Value::String(dest.to_string_lossy().to_string()),
                                );
                            }
                        }
                    }
                }
            }
            // Image items must have an `original` image; thumbnail-only entries are broken ghosts.
            if !resolved.contains_key("original") {
                for f in &written_files {
                    let _ = tokio::fs::remove_file(f).await;
                }
                written_files.clear();
                None
            } else {
                Some(serde_json::Value::Object(resolved).to_string())
            }
        } else {
            None
        };

        if ei.type_ == "image" && image_paths.is_none() {
            // Skip legacy ghost image records that have no original image bytes in the archive.
            skipped += 1;
            continue;
        }

        let remapped_workbench_id = ei.workbench_id.as_deref().and_then(|raw_wb| {
            let trimmed = raw_wb.trim();
            if trimmed.is_empty() || trimmed == "default" {
                Some(local_default_wb_id.clone())
            } else if let Some(mapped) = workbench_id_remap.get(trimmed) {
                Some(mapped.clone())
            } else {
                Some(trimmed.to_string())
            }
        });

        let item = ClipboardItem {
            id: uuid::Uuid::new_v4().to_string(), // 生成新 ID 避免冲突
            type_: ei.type_.clone(),
            content: ei.content.clone(),
            original_content: ei.content.clone(),
            content_hash: ei.content_hash.clone(),
            image_paths,
            ocr_text: ei.ocr_text.clone(),
            code_language: ei.code_language.clone(),
            embedding: None,
            tags: ei.tags.clone(),
            user_note: ei.user_note.clone(),
            metadata: crate::core::models::scrub_sensitive_metadata(ei.metadata.as_deref()),
            is_pinned: ei.is_pinned,
            is_favorite: ei.is_favorite,
            is_deleted: false,
            pinned_at: ei.pinned_at,
            // Clear imported rank values so merged backups never create duplicate rank-1 collisions.
            pin_order: None,
            favorite_order: None,
            workbench_id: remapped_workbench_id,
            created_at: ei.created_at,
            updated_at: ei.updated_at,
            has_raw_formats: false,
            content_truncated: false,
            ocr_truncated: false,
            content_updated: false,
        };

        match manager.insert_item_if_not_exists(&item).await {
            Ok(true) => {
                imported += 1;
                // Import raw formats if present
                if let Some(ref raw_fmts) = ei.raw_formats {
                    let b64 = base64::engine::general_purpose::STANDARD;
                    let formats: Vec<(String, Vec<u8>)> = raw_fmts
                        .iter()
                        .filter_map(|rf| {
                            b64.decode(&rf.data)
                                .ok()
                                .map(|data| (rf.mime_type.clone(), data))
                        })
                        .collect();
                    if !formats.is_empty() {
                        let _ = manager.insert_raw_formats(&item.id, &formats).await;
                    }
                }
            }
            Ok(false) => {
                for f in &written_files {
                    let _ = tokio::fs::remove_file(f).await;
                }
                skipped += 1;
            }
            Err(e) => {
                for f in &written_files {
                    let _ = tokio::fs::remove_file(f).await;
                }
                eprintln!("导入条目失败: {}", e);
                skipped += 1;
            }
        }
    }

    Ok(ImportResult {
        total,
        imported,
        skipped,
    })
}

#[tauri::command]
pub async fn clear_all_data(manager: State<'_, Arc<ClipboardManager>>) -> Result<(), String> {
    manager
        .clear_all_data()
        .await
        .map_err(|e| format!("clear all data failed: {}", e))
}

#[tauri::command]
pub async fn clear_recent_day_data(
    manager: State<'_, Arc<ClipboardManager>>,
) -> Result<usize, String> {
    manager
        .clear_recent_unprotected_days(1)
        .await
        .map_err(|e| format!("clear recent day data failed: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_zip_slip_image_paths() {
        assert_eq!(
            safe_zip_image_filename("images/photo.png").as_deref(),
            Some("photo.png")
        );
        assert!(safe_zip_image_filename("images/../../evil.exe").is_none());
        assert!(safe_zip_image_filename("images/sub/photo.png").is_none());
        assert!(safe_zip_image_filename("images/..\\evil.exe").is_none());
        assert!(safe_zip_image_filename("images/.hidden.png").is_none());
        assert!(safe_zip_image_filename("other/photo.png").is_none());
    }

    #[test]
    fn encrypt_and_decrypt_v2_argon2id_roundtrip() {
        let plaintext = b"Qollect backup payload with unicode \xE4\xB8\xAD\xE6\x96\x87";
        let encrypted = encrypt_data(plaintext, "strong-passphrase").expect("encrypt v2");
        assert!(is_encrypted(&encrypted));
        assert_eq!(&encrypted[..8], MAGIC_V2);

        let decrypted = decrypt_data(&encrypted, "strong-passphrase").expect("decrypt v2");
        assert_eq!(decrypted, plaintext);
        assert!(decrypt_data(&encrypted, "wrong-passphrase").is_err());
    }

    #[test]
    fn decrypt_supports_legacy_v1_archive_format() {
        use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit};

        let plaintext = b"legacy v1 backup";
        let key = blake3::hash(b"old-password");
        let cipher = Aes256Gcm::new_from_slice(key.as_bytes()).unwrap();
        let nonce_bytes = [42u8; 12];
        let ciphertext = cipher
            .encrypt(aes_gcm::Nonce::from_slice(&nonce_bytes), plaintext.as_slice())
            .unwrap();
        let mut blob = Vec::new();
        blob.extend_from_slice(MAGIC_V1);
        blob.extend_from_slice(&nonce_bytes);
        blob.extend_from_slice(&ciphertext);

        assert!(is_encrypted(&blob));
        assert_eq!(decrypt_data(&blob, "old-password").unwrap(), plaintext);
        assert!(decrypt_data(&blob, "wrong").is_err());
    }
}
