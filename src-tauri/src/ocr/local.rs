use super::{provider::OcrProvider, OcrError, OcrResult};
use async_trait::async_trait;
use std::path::Path;
use std::process::Command;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn new_tesseract_command() -> Command {
    let mut cmd = Command::new("tesseract");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// 本地 Tesseract OCR 实现
///
/// 通过命令行调用 tesseract 可执行文件
pub struct LocalOcr {
    language: String,
}

impl LocalOcr {
    pub fn new(language: String) -> Self {
        Self { language }
    }

    /// 检查 Tesseract 是否已安装
    pub fn check_tesseract_installed() -> bool {
        // 尝试执行 tesseract --version
        new_tesseract_command().arg("--version").output().is_ok()
    }

    /// 执行 OCR 识别（带超时终止与 RAII 临时文件清理，防止卡死或泄漏）
    fn do_recognize(&self, image_path: &str) -> Result<String, OcrError> {
        use std::process::Stdio;
        use std::time::{Duration, Instant};

        const TESSERACT_TIMEOUT: Duration = Duration::from_secs(60);

        struct TempTxtGuard(String);
        impl Drop for TempTxtGuard {
            fn drop(&mut self) {
                let _ = std::fs::remove_file(&self.0);
            }
        }

        // 检查文件是否存在
        if !Path::new(image_path).exists() {
            return Err(OcrError::ImageError(format!(
                "图片文件不存在: {}",
                image_path
            )));
        }

        // 创建临时输出文件
        let temp_dir = std::env::temp_dir();
        let output_base = temp_dir.join(format!("ocr_output_{}", uuid::Uuid::new_v4()));
        let output_txt = format!("{}.txt", output_base.display());
        let _cleanup_guard = TempTxtGuard(output_txt.clone());

        // 调用 tesseract: tesseract image.png output -l chi_sim+eng
        let mut child = new_tesseract_command()
            .arg(image_path)
            .arg(&output_base)
            .arg("-l")
            .arg(&self.language)
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| {
                OcrError::EngineError(format!(
                    "执行 tesseract 失败: {}. 请确保已安装 Tesseract OCR",
                    e
                ))
            })?;

        let started = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {
                    if started.elapsed() >= TESSERACT_TIMEOUT {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(OcrError::EngineError(
                            "Tesseract 执行超时（超过 60 秒）已强制终止".to_string(),
                        ));
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(e) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(OcrError::EngineError(format!("等待 Tesseract 失败: {}", e)));
                }
            }
        };

        if !status.success() {
            let mut stderr_buf = String::new();
            if let Some(mut stderr) = child.stderr.take() {
                use std::io::Read;
                let _ = stderr.read_to_string(&mut stderr_buf);
            }
            return Err(OcrError::EngineError(format!(
                "Tesseract 执行失败: {}",
                stderr_buf.trim()
            )));
        }

        // 读取输出文件（_cleanup_guard 保证无论成功还是失败都删除临时文件）
        let text = std::fs::read_to_string(&output_txt).map_err(OcrError::IoError)?;

        Ok(text.trim().to_string())
    }
}

#[async_trait]
impl OcrProvider for LocalOcr {
    async fn recognize(&self, image_path: &str) -> Result<OcrResult, OcrError> {
        // 在异步上下文中执行同步的命令调用
        let language = self.language.clone();
        let path = image_path.to_string();

        let text = tokio::task::spawn_blocking(move || {
            let ocr = LocalOcr::new(language);
            ocr.do_recognize(&path)
        })
        .await
        .map_err(|e| OcrError::EngineError(format!("任务执行失败: {}", e)))??;

        Ok(OcrResult::new(text, "本地 Tesseract".to_string()))
    }

    async fn recognize_bytes(&self, image_data: &[u8]) -> Result<OcrResult, OcrError> {
        // 创建临时文件
        let temp_dir = std::env::temp_dir();
        let temp_file = temp_dir.join(format!("ocr_temp_{}.png", uuid::Uuid::new_v4()));

        // 写入临时文件
        tokio::fs::write(&temp_file, image_data)
            .await
            .map_err(|e| OcrError::IoError(e))?;

        // 识别
        let temp_path_str = temp_file.to_string_lossy().to_string();
        let result = self.recognize(&temp_path_str).await;

        // 删除临时文件
        let _ = tokio::fs::remove_file(&temp_file).await;

        result
    }

    fn provider_name(&self) -> &str {
        "本地 Tesseract"
    }

    async fn is_available(&self) -> bool {
        tokio::task::spawn_blocking(Self::check_tesseract_installed)
            .await
            .unwrap_or(false)
    }
}
