use crate::core::models::ClipboardItem;
use crate::email::config::EmailRelayConfig;
use lettre::message::header::ContentType;
use lettre::message::{Attachment, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{Address, AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use std::path::Path;

const MAX_EMAIL_ATTACHMENTS: usize = 10;
const MAX_EMAIL_SINGLE_FILE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_EMAIL_TOTAL_ATTACHMENT_BYTES: usize = 25 * 1024 * 1024;

fn build_from_mailbox(config: &EmailRelayConfig) -> Result<Mailbox, String> {
    let addr: Address = config
        .from_address
        .trim()
        .parse()
        .map_err(|e| format!("发件人邮箱格式无效: {}", e))?;
    let display = config.from_name.trim();
    Ok(Mailbox::new(
        (!display.is_empty()).then(|| display.to_string()),
        addr,
    ))
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn is_inlineable_image_extension(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "tiff" | "tif" | "jfif"
    )
}

fn attachment_mime_for_extension(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        "pdf" => "application/pdf",
        "txt" | "log" | "md" => "text/plain",
        "json" => "application/json",
        "csv" => "text/csv",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

fn convert_to_web_friendly_image(bytes: Vec<u8>, ext: &str) -> (Vec<u8>, String, String) {
    let lower_ext = ext.to_ascii_lowercase();
    match lower_ext.as_str() {
        "jpg" | "jpeg" | "jfif" => (bytes, "jpg".to_string(), "image/jpeg".to_string()),
        "gif" => (bytes, "gif".to_string(), "image/gif".to_string()),
        "png" => (bytes, "png".to_string(), "image/png".to_string()),
        _ => {
            // 将 WebP, BMP, TIFF 等格式转为通用 PNG，确保各大邮件客户端（尤其是 Outlook、各类移动端/网页端）原生内嵌完整渲染
            if let Ok(dyn_img) = crate::core::thumbnail::decode_image_bounded_default(&bytes) {
                let mut png_bytes = Vec::new();
                let mut cursor = std::io::Cursor::new(&mut png_bytes);
                if dyn_img.write_to(&mut cursor, image::ImageFormat::Png).is_ok() {
                    return (png_bytes, "png".to_string(), "image/png".to_string());
                }
            }
            let mime = match lower_ext.as_str() {
                "webp" => "image/webp",
                "bmp" => "image/bmp",
                "tiff" | "tif" => "image/tiff",
                "svg" => "image/svg+xml",
                "ico" => "image/x-icon",
                "avif" => "image/avif",
                _ => "application/octet-stream",
            };
            (bytes, lower_ext, mime.to_string())
        }
    }
}

struct EmailInlineImage {
    cid: String,
    filename: String,
    mime_type: String,
    bytes: Vec<u8>,
}

struct EmailAttachment {
    filename: String,
    mime_type: String,
    bytes: Vec<u8>,
}

pub struct EmailService;

impl EmailService {
    fn build_transport(config: &EmailRelayConfig) -> Result<AsyncSmtpTransport<Tokio1Executor>, String> {
        let enc_mode = config.encryption.trim().to_ascii_lowercase();
        let effective_port = if config.smtp_port > 0 {
            config.smtp_port
        } else {
            match enc_mode.as_str() {
                "tls" => 465,
                "starttls" => 587,
                "none" | "" => 25,
                other => return Err(format!("不支持的 SMTP 加密模式: {}", other)),
            }
        };

        let smtp_host = config.smtp_host.trim().to_string();
        let builder = match enc_mode.as_str() {
            "tls" => {
                let tls_params = TlsParameters::builder(smtp_host.clone())
                    .dangerous_accept_invalid_certs(config.allow_insecure_certs)
                    .dangerous_accept_invalid_hostnames(config.allow_insecure_certs)
                    .build()
                    .map_err(|e| format!("TLS build error: {}", e))?;
                AsyncSmtpTransport::<Tokio1Executor>::relay(&smtp_host)
                    .map_err(|e| format!("SMTP relay init error: {}", e))?
                    .port(effective_port)
                    .tls(Tls::Wrapper(tls_params))
            }
            "starttls" => {
                let tls_params = TlsParameters::builder(smtp_host.clone())
                    .dangerous_accept_invalid_certs(config.allow_insecure_certs)
                    .dangerous_accept_invalid_hostnames(config.allow_insecure_certs)
                    .build()
                    .map_err(|e| format!("TLS build error: {}", e))?;
                AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&smtp_host)
                    .map_err(|e| format!("SMTP starttls init error: {}", e))?
                    .port(effective_port)
                    .tls(Tls::Required(tls_params))
            }
            "none" | "" => {
                // 明文连接 (内网默认端口 25)
                AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&smtp_host)
                    .port(effective_port)
            }
            other => {
                return Err(format!(
                    "不支持的 SMTP 加密模式 '{}'（仅允许 tls / starttls / none）",
                    other
                ));
            }
        };
        let builder = builder.timeout(Some(std::time::Duration::from_secs(30)));

        // Preserve internal spaces inside SMTP passwords/passphrases (trim leading/trailing whitespace only).
        let clean_password = config.password.trim().to_string();
        let clean_username = if !config.username.trim().is_empty() {
            config.username.trim().to_string()
        } else {
            config.from_address.trim().to_string()
        };

        let transport = if !clean_username.is_empty() && !clean_password.is_empty() {
            builder
                .credentials(Credentials::new(clean_username, clean_password))
                .build()
        } else {
            builder.build()
        };

        Ok(transport)
    }

    pub async fn test_connection(
        config: &EmailRelayConfig,
        target_recipient: Option<String>,
    ) -> Result<String, String> {
        config.validate_connection_fields()?;
        let transport = Self::build_transport(config)?;

        let recipient_str = target_recipient
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| config.from_address.trim().to_string());

        let from_header = build_from_mailbox(config)?;

        let to_header = recipient_str
            .parse()
            .map_err(|e| format!("收件人邮箱格式无效: {}", e))?;

        let subject = format!("{}连通性测试 (Test Connection)", config.subject_prefix);
        let body = format!(
            "恭喜！Qollect 内部邮件中继测试成功。\r\n\r\nSMTP 服务器: {}:{}\r\n发件人: {}\r\n发送时间: {}",
            config.smtp_host,
            config.smtp_port,
            config.from_address,
            chrono::Local::now().format("%Y-%m-%d %H:%M:%S")
        );

        let email = Message::builder()
            .from(from_header)
            .to(to_header)
            .subject(subject)
            .singlepart(SinglePart::plain(body))
            .map_err(|e| format!("构建测试邮件失败: {}", e))?;

        transport
            .send(email)
            .await
            .map_err(|e| format!("SMTP 发送失败: {}", e))?;

        Ok(format!("测试邮件已成功投递至 {}", recipient_str))
    }

    pub async fn send_item(
        config: &EmailRelayConfig,
        item: &ClipboardItem,
        image_dir: &Path,
        target_recipients: Vec<String>,
        custom_subject: Option<String>,
        body_note: Option<String>,
    ) -> Result<String, String> {
        config.validate()?;
        let transport = Self::build_transport(config)?;

        // 确定收件人列表：过滤空白条目后再回退默认收件人或发件人自己
        let cleaned_targets: Vec<String> = target_recipients
            .into_iter()
            .map(|r| r.trim().to_string())
            .filter(|r| !r.is_empty())
            .collect();
        let cleaned_defaults: Vec<String> = config
            .default_recipients
            .iter()
            .map(|r| r.trim().to_string())
            .filter(|r| !r.is_empty())
            .collect();
        let final_recipients = if !cleaned_targets.is_empty() {
            cleaned_targets
        } else if config.send_to_self_by_default {
            vec![config.from_address.trim().to_string()]
        } else if !cleaned_defaults.is_empty() {
            cleaned_defaults
        } else {
            vec![config.from_address.trim().to_string()]
        };

        if final_recipients.is_empty() || final_recipients.iter().all(|r| r.is_empty()) {
            return Err("未指定收件人邮箱".into());
        }

        let from_header = build_from_mailbox(config)?;

        let timestamp_str = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
        let text_content = item.content.as_deref().unwrap_or("");

        // 提取并预处理内嵌图片资产与文件附件（强制路径边界、防 UNC/敏感目录泄漏及总大小上限）
        let mut inline_images: Vec<EmailInlineImage> = Vec::new();
        let mut file_attachments: Vec<EmailAttachment> = Vec::new();
        let mut total_attachment_bytes: usize = 0;

        if item.type_ == "image" {
            if let Some(ref paths_str) = item.image_paths {
                let candidate_strings: Vec<String> =
                    if let Ok(paths) = serde_json::from_str::<serde_json::Value>(paths_str) {
                        [
                            paths.get("original").and_then(|v| v.as_str()),
                            paths.get("raw").and_then(|v| v.as_str()),
                            paths.get("thumbnail").and_then(|v| v.as_str()),
                        ]
                        .into_iter()
                        .flatten()
                        .map(|s| s.to_string())
                        .collect()
                    } else {
                        let trimmed = paths_str.trim();
                        if trimmed.is_empty() {
                            Vec::new()
                        } else {
                            vec![trimmed.to_string()]
                        }
                    };
                let chosen_canonical = candidate_strings.iter().find_map(|p| {
                    let canonical = crate::core::safe_open::canonicalize_non_unc_path(p).ok()?;
                    if crate::core::safe_open::is_path_within_dir(&canonical, image_dir) {
                        Some(canonical)
                    } else {
                        None
                    }
                });

                if let Some(img_path) = chosen_canonical {
                    if let Ok(meta) = tokio::fs::metadata(&img_path).await {
                        if meta.is_file() && meta.len() <= MAX_EMAIL_SINGLE_FILE_BYTES {
                            if let Ok(raw_bytes) = tokio::fs::read(&img_path).await {
                                let ext = img_path
                                    .extension()
                                    .and_then(|e| e.to_str())
                                    .unwrap_or("png")
                                    .to_string();
                                let (bytes, safe_ext, mime) = tokio::task::spawn_blocking(move || {
                                    convert_to_web_friendly_image(raw_bytes, &ext)
                                })
                                .await
                                .map_err(|e| format!("图片转码失败: {}", e))?;
                                if bytes.len() <= MAX_EMAIL_TOTAL_ATTACHMENT_BYTES {
                                    let filename =
                                        format!("qollect_img_{}.{}", timestamp_str, safe_ext);
                                    inline_images.push(EmailInlineImage {
                                        cid: "qollect_img_0".to_string(),
                                        filename,
                                        mime_type: mime,
                                        bytes,
                                    });
                                }
                            }
                        }
                    }
                }
            }
        } else if item.type_ == "file" {
            let paths: Vec<&str> = text_content
                .lines()
                .map(|l| l.trim())
                .filter(|l| !l.is_empty())
                .take(MAX_EMAIL_ATTACHMENTS)
                .collect();

            for path_str in paths {
                let Ok(canonical) = crate::core::safe_open::canonicalize_non_unc_path(path_str)
                else {
                    continue;
                };
                if crate::core::safe_open::is_sensitive_app_data_path(&canonical) {
                    continue;
                }
                if let Ok(metadata) = tokio::fs::metadata(&canonical).await {
                    if metadata.is_file() && metadata.len() <= MAX_EMAIL_SINGLE_FILE_BYTES {
                        if total_attachment_bytes.saturating_add(metadata.len() as usize)
                            > MAX_EMAIL_TOTAL_ATTACHMENT_BYTES
                        {
                            continue;
                        }
                        if let Ok(raw_bytes) = tokio::fs::read(&canonical).await {
                            let ext = canonical
                                .extension()
                                .and_then(|e| e.to_str())
                                .unwrap_or("")
                                .to_string();
                            let original_name = canonical
                                .file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or("attachment")
                                .to_string();

                            if is_inlineable_image_extension(&ext) {
                                let ext_for_convert = ext.clone();
                                let (bytes, safe_ext, mime) = tokio::task::spawn_blocking(move || {
                                    convert_to_web_friendly_image(raw_bytes, &ext_for_convert)
                                })
                                .await
                                .map_err(|e| format!("图片转码失败: {}", e))?;
                                if total_attachment_bytes.saturating_add(bytes.len())
                                    > MAX_EMAIL_TOTAL_ATTACHMENT_BYTES
                                {
                                    continue;
                                }
                                total_attachment_bytes =
                                    total_attachment_bytes.saturating_add(bytes.len());
                                let final_filename = if safe_ext != ext.to_lowercase() {
                                    let stem = Path::new(&original_name)
                                        .file_stem()
                                        .and_then(|s| s.to_str())
                                        .unwrap_or("image");
                                    format!("{}.{}", stem, safe_ext)
                                } else {
                                    original_name
                                };
                                inline_images.push(EmailInlineImage {
                                    cid: format!("qollect_img_{}", inline_images.len()),
                                    filename: final_filename,
                                    mime_type: mime,
                                    bytes,
                                });
                            } else {
                                total_attachment_bytes =
                                    total_attachment_bytes.saturating_add(raw_bytes.len());
                                file_attachments.push(EmailAttachment {
                                    filename: original_name,
                                    mime_type: attachment_mime_for_extension(&ext).to_string(),
                                    bytes: raw_bytes,
                                });
                            }
                        }
                    }
                }
            }
        }

        if item.type_ == "image" && inline_images.is_empty() {
            return Err(
                "图片文件不存在、超出 20MB 限制或无法读取，已取消发送以避免寄出空占位邮件"
                    .to_string(),
            );
        }
        if item.type_ == "file" && inline_images.is_empty() && file_attachments.is_empty() {
            return Err(
                "没有可附加的有效文件（不支持文件夹、缺失路径、远程 UNC 路径或超出 20MB 限制）"
                    .to_string(),
            );
        }

        let is_image_asset = item.type_ == "image" || (!inline_images.is_empty() && file_attachments.is_empty());

        let default_subject = if is_image_asset {
            format!("{}收集箱分享 | 图片资产_{}", config.subject_prefix, timestamp_str)
        } else if item.type_ == "file" {
            format!("{}收集箱分享 | 文件资产_{}", config.subject_prefix, timestamp_str)
        } else {
            let snippet = text_content.chars().take(25).collect::<String>().replace(['\r', '\n'], " ");
            let trimmed = snippet.trim();
            if trimmed.is_empty() {
                format!("{}收集箱文字分享_{}", config.subject_prefix, timestamp_str)
            } else {
                format!("{}收集箱文字分享 | {}", config.subject_prefix, trimmed)
            }
        };

        let subject = custom_subject
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(default_subject);

        let mut email_builder = Message::builder()
            .from(from_header)
            .subject(subject);

        for recipient in &final_recipients {
            let to_header = recipient
                .trim()
                .parse()
                .map_err(|e| format!("收件人邮箱格式无效 ({}): {}", recipient, e))?;
            email_builder = email_builder.to(to_header);
        }

        let share_time = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();

        let type_desc = if is_image_asset {
            "图片资产 (已内嵌展示)"
        } else if item.type_ == "file" {
            "本地文件资产"
        } else {
            "文本 / 代码资产"
        };

        let source_app = item.metadata.as_ref().and_then(|meta_str| {
            serde_json::from_str::<serde_json::Value>(meta_str)
                .ok()?
                .get("source_app")?
                .as_str()
                .map(|s| s.to_string())
        });

        let mut plain_body = String::new();
        if let Some(ref note) = body_note {
            if !note.trim().is_empty() {
                plain_body.push_str("【分享附言】\r\n");
                plain_body.push_str(note.trim());
                plain_body.push_str("\r\n\r\n----------------------------------------\r\n");
            }
        }
        plain_body.push_str("【Qollect 收集箱内容分享】\r\n");
        plain_body.push_str(&format!("资产类型: {}\r\n", type_desc));
        plain_body.push_str(&format!("分享时间: {}\r\n", share_time));
        if let Some(ref app) = source_app {
            if !app.trim().is_empty() {
                plain_body.push_str(&format!("来源应用: {}\r\n", app.trim()));
            }
        }
        if let Some(ref note) = item.user_note {
            if !note.trim().is_empty() {
                plain_body.push_str(&format!("条目备注: {}\r\n", note.trim()));
            }
        }
        if let Some(ref tags) = item.tags {
            if !tags.trim().is_empty() && tags != "[]" {
                plain_body.push_str(&format!("关联标签: {}\r\n", tags.trim()));
            }
        }
        plain_body.push_str("----------------------------------------\r\n");

        if !inline_images.is_empty() {
            for img in &inline_images {
                plain_body.push_str(&format!("[图片内容已内嵌展示: {}]\r\n", img.filename));
            }
            if let Some(ref ocr) = item.ocr_text {
                if !ocr.trim().is_empty() {
                    plain_body.push_str("\r\n【图片识别文本 (OCR)】\r\n");
                    plain_body.push_str(ocr.trim());
                    plain_body.push_str("\r\n");
                }
            }
        }
        if !file_attachments.is_empty() {
            plain_body.push_str("\r\n【包含附件列表】\r\n");
            for att in &file_attachments {
                plain_body.push_str(&format!("- {}\r\n", att.filename));
            }
        }
        if inline_images.is_empty() && file_attachments.is_empty() && !text_content.is_empty() {
            plain_body.push_str("\r\n【正文内容】\r\n");
            plain_body.push_str(text_content);
            plain_body.push_str("\r\n");
        }

        // 构建美观 HTML 正文
        let mut html_body = String::from(r##"<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; background-color: #f8fafc; color: #1e293b; margin: 0; padding: 20px; }
.card { max-width: 640px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; box-shadow: 0 4px 16px rgba(0,0,0,0.06); overflow: hidden; }
.header { background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%); color: #ffffff; padding: 18px 24px; }
.header h2 { margin: 0; font-size: 18px; font-weight: 600; }
.header p { margin: 4px 0 0 0; font-size: 12px; opacity: 0.9; }
.note-box { margin: 16px 24px 0 24px; background: #eff6ff; border: 1px solid #bfdbfe; border-left: 4px solid #3b82f6; border-radius: 6px; padding: 12px 16px; font-size: 13px; color: #1e40af; line-height: 1.5; }
.meta { padding: 14px 24px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; font-size: 13px; line-height: 1.6; color: #475569; margin-top: 14px; }
.meta-row { display: flex; margin-bottom: 4px; }
.meta-label { font-weight: 600; width: 75px; color: #334155; flex-shrink: 0; }
.content { padding: 20px 24px; }
.content-block { margin-bottom: 16px; }
.content-toolbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; flex-wrap: wrap; gap: 6px; }
.toolbar-actions { display: inline-flex; align-items: center; gap: 8px; }
.content-title { font-size: 13px; font-weight: 600; color: #334155; }
.qollect-tip-badge { font-size: 11px; color: #475569; background: #eff6ff; border: 1px solid #bfdbfe; padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; font-weight: 500; }
.qollect-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 12px;
  font-size: 12px;
  font-weight: 500;
  color: #2563eb;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  border-radius: 6px;
  cursor: pointer;
  text-decoration: none;
  font-family: inherit;
  transition: all 0.15s ease;
}
.qollect-copy-btn:hover {
  background: #dbeafe;
  border-color: #93c5fd;
  color: #1d4ed8;
}
.img-container { text-align: center; margin: 8px 0; }
.img-container img { max-width: 100%; height: auto; border-radius: 8px; border: 1px solid #e2e8f0; box-shadow: 0 4px 12px rgba(0,0,0,0.08); display: block; margin: 0 auto; }
.ocr-box { background: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #3b82f6; border-radius: 6px; padding: 14px 18px; }
.ocr-title { font-size: 13px; font-weight: 600; color: #2563eb; margin-bottom: 8px; }
.ocr-content {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  color: #1e293b;
  user-select: all;
  -webkit-user-select: all;
  -moz-user-select: all;
  -ms-user-select: all;
  cursor: pointer;
}
.text-content {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  background: #f8fafc;
  padding: 16px;
  border-radius: 6px;
  border: 1px solid #e2e8f0;
  user-select: all;
  -webkit-user-select: all;
  -moz-user-select: all;
  -ms-user-select: all;
  cursor: pointer;
  box-sizing: border-box;
  transition: border-color 0.15s, background-color 0.15s;
}
.text-content:hover, .ocr-content:hover {
  border-color: #93c5fd;
  background-color: #f1f5f9;
}
.footer { padding: 14px 24px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center; font-size: 12px; color: #94a3b8; }
</style>
</head>
<body>
<div class="card">
<div class="header">
  <h2>Qollect 收集箱分享</h2>
  <p>来自桌面端 Qollect 剪贴板管理器的安全分享</p>
</div>
"##);

        if let Some(ref note) = body_note {
            if !note.trim().is_empty() {
                html_body.push_str(&format!(
                    r#"<div class="note-box"><strong>附言：</strong>{}</div>
"#,
                    html_escape(note.trim())
                ));
            }
        }

        html_body.push_str("<div class=\"meta\">\r\n");
        html_body.push_str(&format!(
            r#"  <div class="meta-row"><span class="meta-label">资产类型:</span><span>{}</span></div>
  <div class="meta-row"><span class="meta-label">分享时间:</span><span>{}</span></div>"#,
            html_escape(type_desc),
            html_escape(&share_time)
        ));

        if let Some(ref app) = source_app {
            if !app.trim().is_empty() {
                html_body.push_str(&format!(
                    r#"
  <div class="meta-row"><span class="meta-label">来源应用:</span><span>{}</span></div>"#,
                    html_escape(app.trim())
                ));
            }
        }

        if let Some(ref note) = item.user_note {
            if !note.trim().is_empty() {
                html_body.push_str(&format!(
                    r#"
  <div class="meta-row"><span class="meta-label">条目备注:</span><span>{}</span></div>"#,
                    html_escape(note.trim())
                ));
            }
        }

        if let Some(ref tags) = item.tags {
            if !tags.trim().is_empty() && tags != "[]" {
                html_body.push_str(&format!(
                    r#"
  <div class="meta-row"><span class="meta-label">关联标签:</span><span>{}</span></div>"#,
                    html_escape(tags.trim())
                ));
            }
        }

        html_body.push_str("\r\n</div>\r\n<div class=\"content\">\r\n");

        if !inline_images.is_empty() {
            for (idx, img) in inline_images.iter().enumerate() {
                let img_id = format!("qollect-img-asset-{}", idx);
                let title = if inline_images.len() > 1 {
                    format!("图片资产 #{} ({})", idx + 1, html_escape(&img.filename))
                } else {
                    "图片资产".to_string()
                };
                html_body.push_str(&format!(
                    r##"  <div class="content-block">
    <div class="content-toolbar">
      <span class="content-title">{}</span>
      <div class="toolbar-actions">
        <span class="qollect-tip-badge">💡 右键“复制图片”或长按复制</span>
        <button type="button" class="qollect-copy-btn" onclick="qollectCopyImageById('{}', this)" title="一键复制图片">
          🖼️ 一键复制图片
        </button>
      </div>
    </div>
    <div class="img-container">
      <img id="{}" src="cid:{}" alt="{}" />
    </div>
  </div>
"##,
                    title,
                    img_id,
                    img_id,
                    img.cid,
                    html_escape(&img.filename)
                ));
            }

            if item.type_ == "file" {
                let safe_names = inline_images
                    .iter()
                    .map(|img| img.filename.as_str())
                    .collect::<Vec<_>>()
                    .join(", ");
                if !safe_names.is_empty() {
                    html_body.push_str(&format!(
                        r##"  <div style="font-size: 12px; color: #64748b; margin: -6px 0 16px 0; padding: 0 4px; word-break: break-all;">
    <strong>已附图片文件：</strong>{}
  </div>
"##,
                        html_escape(&safe_names)
                    ));
                }
            }

            if let Some(ref ocr) = item.ocr_text {
                if !ocr.trim().is_empty() {
                    html_body.push_str(&format!(
                        r##"  <div class="content-block" style="margin-top: 18px;">
    <div class="content-toolbar">
      <span class="content-title">图片识别文本 (OCR)</span>
      <div class="toolbar-actions">
        <span class="qollect-tip-badge">💡 单击框内全选 · 按 Ctrl+C 复制</span>
        <button type="button" class="qollect-copy-btn" onclick="qollectCopyText(this)" title="复制识别出的文本">
          📋 复制识别文本
        </button>
      </div>
    </div>
    <div class="ocr-box">
      <pre class="ocr-content copy-target">{}</pre>
    </div>
  </div>
"##,
                        html_escape(ocr.trim())
                    ));
                }
            }
        }

        if !file_attachments.is_empty() {
            html_body.push_str(r##"  <div class="content-block">
    <div class="content-toolbar">
      <span class="content-title">包含附件列表</span>
      <div class="toolbar-actions">
        <span class="qollect-tip-badge">💡 单击框内全选 · 按 Ctrl+C 复制</span>
        <button type="button" class="qollect-copy-btn" onclick="qollectCopyText(this)" title="复制附件列表">
          📋 复制列表
        </button>
      </div>
    </div>
    <div class="ocr-box">
      <pre class="ocr-content copy-target">"##);
            for att in &file_attachments {
                html_body.push_str(&format!("📎 {}\r\n", html_escape(&att.filename)));
            }
            html_body.push_str(r##"</pre>
    </div>
  </div>
"##);
        }

        if inline_images.is_empty() && file_attachments.is_empty() && !text_content.is_empty() {
            html_body.push_str(&format!(
                r##"  <div class="content-block">
    <div class="content-toolbar">
      <span class="content-title">正文内容</span>
      <div class="toolbar-actions">
        <span class="qollect-tip-badge">💡 单击框内全选 · 按 Ctrl+C 复制</span>
        <button type="button" class="qollect-copy-btn" onclick="qollectCopyText(this)" title="一键复制正文内容">
          📋 一键复制内容
        </button>
      </div>
    </div>
    <pre class="text-content copy-target">{}</pre>
  </div>
"##,
                html_escape(text_content)
            ));
        }

        html_body.push_str(r##"</div>
<div class="footer">
  <p style="margin: 0 0 4px 0; font-weight: 500; color: #64748b;">由 Qollect 剪贴板提供支持</p>
  <p style="margin: 0; font-size: 11px; color: #94a3b8;">
    💡 提示：若您的邮件客户端安全策略禁用了按钮脚本，直接单击上方正文框即可一键全选全部文本，按 Ctrl+C (Mac ⌘+C) 或长按即可秒速复制。
  </p>
</div>
</div>
<script>
function qollectSelectTarget(el) {
  if (!el) return;
  try {
    var range = document.createRange();
    range.selectNodeContents(el);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  } catch(e) {}
}

function qollectCopyText(btn) {
  try {
    var block = btn.closest ? btn.closest('.content-block') : btn.parentNode.parentNode.parentNode;
    var target = block ? block.querySelector('.copy-target') : null;
    if (!target) return;
    qollectSelectTarget(target);
    var text = target.innerText || target.textContent || '';
    if (!text) return;

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function() {
        qollectShowFeedback(btn, '已复制 ✓', true);
      }).catch(function() {
        qollectExecCommandCopy(text, btn, target);
      });
    } else {
      qollectExecCommandCopy(text, btn, target);
    }
  } catch(e) {
    qollectShowFeedback(btn, '已全选，按 Ctrl+C 复制', true);
  }
}

function qollectExecCommandCopy(text, btn, target) {
  try {
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch(_) {}
    if (!ok) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ok = document.execCommand('copy');
      document.body.removeChild(ta);
    }
    if (ok) {
      qollectShowFeedback(btn, '已复制 ✓', true);
    } else {
      if (target) qollectSelectTarget(target);
      qollectShowFeedback(btn, '已全选，按 Ctrl+C 复制', true);
    }
  } catch(e) {
    if (target) qollectSelectTarget(target);
    qollectShowFeedback(btn, '已全选，按 Ctrl+C 复制', true);
  }
}

function qollectCopyImageById(id, btn) {
  try {
    var img = document.getElementById(id);
    if (!img) return;
    if (!navigator.clipboard || !window.ClipboardItem) {
      qollectSelectImg(img, btn);
      return;
    }
    var canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width || 600;
    canvas.height = img.naturalHeight || img.height || 400;
    var ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    canvas.toBlob(function(blob) {
      if (!blob) {
        qollectSelectImg(img, btn);
        return;
      }
      navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function() {
        qollectShowFeedback(btn, '图片已复制 ✓', true);
      }).catch(function() {
        qollectSelectImg(img, btn);
      });
    }, 'image/png');
  } catch(e) {
    var imgNode = document.getElementById(id);
    if (imgNode) qollectSelectImg(imgNode, btn);
  }
}

function qollectCopyImage(btn) {
  qollectCopyImageById('qollect-img-asset-0', btn);
}

function qollectSelectImg(img, btn) {
  try {
    var range = document.createRange();
    range.selectNode(img);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    qollectShowFeedback(btn, '已选中图片，按 Ctrl+C 复制', true);
  } catch(e) {
    qollectShowFeedback(btn, '请右键图片复制', false);
  }
}

function qollectShowFeedback(btn, msg, success) {
  if (!btn) return;
  var oldHtml = btn.getAttribute('data-original-html');
  if (!oldHtml) {
    oldHtml = btn.innerHTML;
    btn.setAttribute('data-original-html', oldHtml);
  }
  btn.textContent = msg;
  btn.style.background = success ? '#ecfdf5' : '#fef2f2';
  btn.style.borderColor = success ? '#a7f3d0' : '#fecaca';
  btn.style.color = success ? '#059669' : '#dc2626';
  setTimeout(function() {
    btn.innerHTML = oldHtml;
    btn.style.background = '#eff6ff';
    btn.style.borderColor = '#bfdbfe';
    btn.style.color = '#2563eb';
  }, 2200);
}
</script>
</body>
</html>"##);

        let email = if !inline_images.is_empty() {
            let mut related = MultiPart::related().singlepart(SinglePart::html(html_body));
            for img in inline_images {
                let ct = ContentType::parse(&img.mime_type)
                    .unwrap_or_else(|_| ContentType::parse("image/png").unwrap());
                let inline_attachment = Attachment::new_inline_with_name(img.cid, img.filename)
                    .body(img.bytes, ct);
                related = related.singlepart(inline_attachment);
            }
            let alternative = MultiPart::alternative()
                .singlepart(SinglePart::plain(plain_body))
                .multipart(related);

            if !file_attachments.is_empty() {
                let mut mixed = MultiPart::mixed().multipart(alternative);
                for file_att in file_attachments {
                    let ct = ContentType::parse(&file_att.mime_type)
                        .unwrap_or_else(|_| ContentType::parse("application/octet-stream").unwrap());
                    mixed = mixed.singlepart(Attachment::new(file_att.filename).body(file_att.bytes, ct));
                }
                email_builder.multipart(mixed).map_err(|e| format!("构建多部分邮件失败: {}", e))?
            } else {
                email_builder.multipart(alternative).map_err(|e| format!("构建邮件失败: {}", e))?
            }
        } else if !file_attachments.is_empty() {
            let alternative = MultiPart::alternative()
                .singlepart(SinglePart::plain(plain_body))
                .singlepart(SinglePart::html(html_body));
            let mut mixed = MultiPart::mixed().multipart(alternative);
            for file_att in file_attachments {
                let ct = ContentType::parse(&file_att.mime_type)
                    .unwrap_or_else(|_| ContentType::parse("application/octet-stream").unwrap());
                mixed = mixed.singlepart(Attachment::new(file_att.filename).body(file_att.bytes, ct));
            }
            email_builder.multipart(mixed).map_err(|e| format!("构建多部分邮件失败: {}", e))?
        } else {
            let alternative = MultiPart::alternative()
                .singlepart(SinglePart::plain(plain_body))
                .singlepart(SinglePart::html(html_body));
            email_builder.multipart(alternative).map_err(|e| format!("构建邮件失败: {}", e))?
        };

        transport
            .send(email)
            .await
            .map_err(|e| format!("邮件发送失败: {}", e))?;

        let recipients_str = final_recipients.join(", ");
        Ok(recipients_str)
    }
}
