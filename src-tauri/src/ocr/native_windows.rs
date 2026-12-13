use super::super::{provider::OcrProvider, OcrError, OcrResult};
use async_trait::async_trait;

pub struct WindowsNativeOcr;

impl WindowsNativeOcr {
    pub fn new() -> Self {
        Self
    }

    fn do_recognize(image_path: &str) -> Result<String, OcrError> {
        use windows::core::HSTRING;
        use windows::Graphics::Imaging::BitmapDecoder;
        use windows::Media::Ocr::OcrEngine;
        use windows::Storage::StorageFile;

        struct TempFileGuard(Option<std::path::PathBuf>);
        impl Drop for TempFileGuard {
            fn drop(&mut self) {
                if let Some(ref p) = self.0 {
                    let _ = std::fs::remove_file(p);
                }
            }
        }

        // WinRT StorageFile::GetFileFromPathAsync requires a normalized absolute Win32 path
        // WITHOUT the `\\?\` extended-length prefix.
        let canonical = std::fs::canonicalize(image_path)
            .map_err(|e| OcrError::ImageError(format!("Failed to resolve image path: {}", e)))?;
        let canonical_str = canonical.to_string_lossy();
        let clean_path = canonical_str
            .strip_prefix("\\\\?\\")
            .unwrap_or(&canonical_str)
            .to_string();

        // Windows.Media.Ocr rejects images wider/taller than OcrEngine::MaxImageDimension (typically 2600px).
        // Use content-based format sniffing (`with_guessed_format`) because JPEG/WebP/GIF bytes may carry a `.png` filename.
        let max_dim = OcrEngine::MaxImageDimension().unwrap_or(2600).min(2400);
        let mut temp_guard = TempFileGuard(None);
        let guessed_dims = image::ImageReader::open(&clean_path)
            .ok()
            .and_then(|r| r.with_guessed_format().ok())
            .and_then(|r| r.into_dimensions().ok());
        let effective_path = if let Some((w, h)) = guessed_dims {
            if w > max_dim || h > max_dim {
                let img = image::ImageReader::open(&clean_path)
                    .map_err(|e| OcrError::ImageError(format!("Failed to open oversized image for OCR: {}", e)))?
                    .with_guessed_format()
                    .map_err(|e| OcrError::ImageError(format!("Failed to detect image format for OCR: {}", e)))?
                    .decode()
                    .map_err(|e| OcrError::ImageError(format!("Failed to decode oversized image for OCR: {}", e)))?;
                let resized = crate::core::thumbnail::generate_thumbnail(&img, max_dim);
                let tmp = std::env::temp_dir()
                    .join(format!("qollect_win_ocr_{}.png", uuid::Uuid::new_v4()));
                resized.save(&tmp).map_err(|e| {
                    OcrError::ImageError(format!("Failed to write downscaled OCR image: {}", e))
                })?;
                let tmp_str = tmp.to_string_lossy().to_string();
                let tmp_clean = tmp_str.strip_prefix("\\\\?\\").unwrap_or(&tmp_str).to_string();
                temp_guard.0 = Some(tmp);
                tmp_clean
            } else {
                clean_path
            }
        } else {
            clean_path
        };

        let path = HSTRING::from(effective_path);
        let file = StorageFile::GetFileFromPathAsync(&path)
            .map_err(|e| OcrError::EngineError(format!("Failed to open file: {}", e)))?
            .get()
            .map_err(|e| OcrError::EngineError(format!("Failed to open file: {}", e)))?;

        let stream = file
            .OpenReadAsync()
            .map_err(|e| OcrError::EngineError(format!("Failed to open stream: {}", e)))?
            .get()
            .map_err(|e| OcrError::EngineError(format!("Failed to open stream: {}", e)))?;

        let decoder = BitmapDecoder::CreateAsync(&stream)
            .map_err(|e| OcrError::EngineError(format!("Failed to create decoder: {}", e)))?
            .get()
            .map_err(|e| OcrError::EngineError(format!("Failed to create decoder: {}", e)))?;

        let bitmap = decoder
            .GetSoftwareBitmapAsync()
            .map_err(|e| OcrError::EngineError(format!("Failed to get bitmap: {}", e)))?
            .get()
            .map_err(|e| OcrError::EngineError(format!("Failed to get bitmap: {}", e)))?;

        let engine = OcrEngine::TryCreateFromUserProfileLanguages()
            .map_err(|e| OcrError::EngineError(format!("Failed to create OCR engine: {}", e)))?;

        let result = engine
            .RecognizeAsync(&bitmap)
            .map_err(|e| OcrError::EngineError(format!("OCR recognition failed: {}", e)))?
            .get()
            .map_err(|e| OcrError::EngineError(format!("OCR recognition failed: {}", e)))?;

        let text = result
            .Text()
            .map_err(|e| OcrError::EngineError(format!("Failed to get text: {}", e)))?;

        Ok(text.to_string_lossy())
    }
}

#[async_trait]
impl OcrProvider for WindowsNativeOcr {
    async fn recognize(&self, image_path: &str) -> Result<OcrResult, OcrError> {
        let path = image_path.to_string();
        let text = tokio::task::spawn_blocking(move || Self::do_recognize(&path))
            .await
            .map_err(|e| OcrError::EngineError(format!("Task failed: {}", e)))??;

        Ok(OcrResult::new(text, "Native OCR".to_string()))
    }

    async fn recognize_bytes(&self, image_data: &[u8]) -> Result<OcrResult, OcrError> {
        let temp_dir = std::env::temp_dir();
        let temp_file = temp_dir.join(format!("native_ocr_{}.png", uuid::Uuid::new_v4()));

        tokio::fs::write(&temp_file, image_data)
            .await
            .map_err(|e| OcrError::IoError(e))?;

        let temp_path_str = temp_file.to_string_lossy().to_string();
        let result = self.recognize(&temp_path_str).await;

        let _ = tokio::fs::remove_file(&temp_file).await;

        result
    }

    fn provider_name(&self) -> &str {
        "Native OCR"
    }

    async fn is_available(&self) -> bool {
        tokio::task::spawn_blocking(|| {
            windows::Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages().is_ok()
        })
        .await
        .unwrap_or(false)
    }
}
