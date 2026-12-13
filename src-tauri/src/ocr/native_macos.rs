use super::super::{provider::OcrProvider, OcrError, OcrResult};
use async_trait::async_trait;

pub struct MacNativeOcr;

impl MacNativeOcr {
    pub fn new() -> Self {
        Self
    }

    fn do_recognize(image_path: &str) -> Result<String, OcrError> {
        use cocoa::base::{id, nil};
        use cocoa::foundation::NSAutoreleasePool;
        use objc::runtime::{Class, Object, BOOL, YES};
        use objc::{msg_send, sel, sel_impl};
        use std::ffi::CString;

        struct PoolGuard(id);
        impl Drop for PoolGuard {
            fn drop(&mut self) {
                unsafe {
                    if self.0 != nil {
                        self.0.drain();
                    }
                }
            }
        }

        struct ObjcOwned(*mut Object);
        impl Drop for ObjcOwned {
            fn drop(&mut self) {
                if !self.0.is_null() {
                    unsafe {
                        let _: () = msg_send![self.0, release];
                    }
                }
            }
        }

        unsafe {
            let _pool = PoolGuard(NSAutoreleasePool::new(nil));

            // Load image: NSImage -> CGImage
            let ns_string_cls = Class::get("NSString")
                .ok_or_else(|| OcrError::EngineError("NSString class not found".into()))?;
            let c_path = CString::new(image_path)
                .map_err(|e| OcrError::EngineError(format!("Invalid path: {}", e)))?;
            let ns_path: *mut Object =
                msg_send![ns_string_cls, stringWithUTF8String: c_path.as_ptr()];

            let ns_image_cls = Class::get("NSImage")
                .ok_or_else(|| OcrError::EngineError("NSImage class not found".into()))?;
            let ns_image_raw: *mut Object = msg_send![ns_image_cls, alloc];
            let ns_image_raw: *mut Object = msg_send![ns_image_raw, initWithContentsOfFile: ns_path];
            if ns_image_raw.is_null() {
                return Err(OcrError::ImageError(format!(
                    "Failed to load image: {}",
                    image_path
                )));
            }
            let ns_image = ObjcOwned(ns_image_raw);

            // Get full-resolution CGImage from NSImage by passing NULL for proposedDestRect
            let null_rect: *mut cocoa::foundation::NSRect = std::ptr::null_mut();
            let null_ptr: *mut Object = std::ptr::null_mut();
            let cg_image: *mut Object =
                msg_send![ns_image.0, CGImageForProposedRect: null_rect context: null_ptr hints: null_ptr];
            if cg_image.is_null() {
                return Err(OcrError::ImageError("Failed to get CGImage".into()));
            }

            // Create VNImageRequestHandler
            let handler_cls = Class::get("VNImageRequestHandler")
                .ok_or_else(|| OcrError::EngineError("VNImageRequestHandler not found".into()))?;
            let handler_raw: *mut Object = msg_send![handler_cls, alloc];
            let options_cls = Class::get("NSDictionary")
                .ok_or_else(|| OcrError::EngineError("NSDictionary not found".into()))?;
            let empty_dict: *mut Object = msg_send![options_cls, dictionary];
            let handler_raw: *mut Object =
                msg_send![handler_raw, initWithCGImage: cg_image options: empty_dict];
            if handler_raw.is_null() {
                return Err(OcrError::EngineError(
                    "Failed to initialize VNImageRequestHandler".into(),
                ));
            }
            let handler = ObjcOwned(handler_raw);

            // Create VNRecognizeTextRequest
            let request_cls = Class::get("VNRecognizeTextRequest")
                .ok_or_else(|| OcrError::EngineError("VNRecognizeTextRequest not found".into()))?;
            let request_raw: *mut Object = msg_send![request_cls, alloc];
            let request_raw: *mut Object = msg_send![request_raw, init];
            if request_raw.is_null() {
                return Err(OcrError::EngineError(
                    "Failed to initialize VNRecognizeTextRequest".into(),
                ));
            }
            let request = ObjcOwned(request_raw);

            // Set recognition languages: Chinese + English
            let ns_array_cls = Class::get("NSArray")
                .ok_or_else(|| OcrError::EngineError("NSArray not found".into()))?;
            let lang_zh: *mut Object = msg_send![ns_string_cls, stringWithUTF8String: CString::new("zh-Hans").unwrap().as_ptr()];
            let lang_en: *mut Object = msg_send![ns_string_cls, stringWithUTF8String: CString::new("en").unwrap().as_ptr()];
            let langs: *mut Object =
                msg_send![ns_array_cls, arrayWithObjects: &[lang_zh, lang_en][0] count: 2usize];
            let _: () = msg_send![request.0, setRecognitionLanguages: langs];

            // Set accurate recognition level (VNRequestTextRecognitionLevelAccurate = 0, Fast = 1).
            // Fast mode does not support zh-Hans (Simplified Chinese).
            let _: () = msg_send![request.0, setRecognitionLevel: 0i64];

            // Perform request
            let requests: *mut Object = msg_send![ns_array_cls, arrayWithObject: request.0];
            let mut error: *mut Object = std::ptr::null_mut();
            let success: BOOL = msg_send![handler.0, performRequests: requests error: &mut error];

            if success != YES {
                let err_msg = if !error.is_null() {
                    let desc: *mut Object = msg_send![error, localizedDescription];
                    let c_str: *const i8 = if !desc.is_null() {
                        msg_send![desc, UTF8String]
                    } else {
                        std::ptr::null()
                    };
                    if c_str.is_null() {
                        "Unknown Vision error".to_string()
                    } else {
                        std::ffi::CStr::from_ptr(c_str)
                            .to_string_lossy()
                            .into_owned()
                    }
                } else {
                    "Unknown Vision error".to_string()
                };
                return Err(OcrError::EngineError(format!(
                    "Vision request failed: {}",
                    err_msg
                )));
            }

            // Extract results
            let results: *mut Object = msg_send![request.0, results];
            let count: usize = msg_send![results, count];
            let mut text_parts: Vec<String> = Vec::new();

            for i in 0..count {
                let observation: *mut Object = msg_send![results, objectAtIndex: i];
                let candidates: *mut Object = msg_send![observation, topCandidates: 1usize];
                let candidate_count: usize = msg_send![candidates, count];
                if candidate_count > 0 {
                    let candidate: *mut Object = msg_send![candidates, objectAtIndex: 0usize];
                    let text_obj: *mut Object = msg_send![candidate, string];
                    let c_str: *const i8 = msg_send![text_obj, UTF8String];
                    if !c_str.is_null() {
                        let s = std::ffi::CStr::from_ptr(c_str)
                            .to_string_lossy()
                            .into_owned();
                        text_parts.push(s);
                    }
                }
            }

            Ok(text_parts.join("\n"))
        }
    }
}

#[async_trait]
impl OcrProvider for MacNativeOcr {
    async fn recognize(&self, image_path: &str) -> Result<OcrResult, OcrError> {
        let path = image_path.to_string();
        let text = tokio::task::spawn_blocking(move || Self::do_recognize(&path))
            .await
            .map_err(|e| OcrError::EngineError(format!("Task failed: {}", e)))??;

        Ok(OcrResult::new(text, "Native OCR".to_string()))
    }

    async fn recognize_bytes(&self, image_data: &[u8]) -> Result<OcrResult, OcrError> {
        struct TempFileGuard(std::path::PathBuf);
        impl Drop for TempFileGuard {
            fn drop(&mut self) {
                let _ = std::fs::remove_file(&self.0);
            }
        }

        let temp_dir = std::env::temp_dir();
        let temp_file = temp_dir.join(format!("native_ocr_{}.png", uuid::Uuid::new_v4()));

        {
            use std::io::Write;
            use std::os::unix::fs::OpenOptionsExt;
            let data = image_data.to_vec();
            let path = temp_file.clone();
            tokio::task::spawn_blocking(move || -> std::io::Result<()> {
                let mut f = std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .mode(0o600)
                    .open(&path)?;
                f.write_all(&data)
            })
            .await
            .map_err(|e| OcrError::EngineError(format!("Temp file write failed: {}", e)))?
            .map_err(OcrError::IoError)?;
        }
        let _cleanup = TempFileGuard(temp_file.clone());

        let temp_path_str = temp_file.to_string_lossy().to_string();
        self.recognize(&temp_path_str).await
    }

    fn provider_name(&self) -> &str {
        "Native OCR"
    }

    async fn is_available(&self) -> bool {
        objc::runtime::Class::get("VNImageRequestHandler").is_some()
            && objc::runtime::Class::get("VNRecognizeTextRequest").is_some()
    }
}
