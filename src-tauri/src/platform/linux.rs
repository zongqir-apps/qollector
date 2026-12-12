use super::clipboard_trait::{ClipboardCallback, ClipboardError, PlatformClipboard};
use crate::core::models::{ClipboardContent, WindowMetadata};
use async_trait::async_trait;

pub struct LinuxClipboard;

impl LinuxClipboard {
    pub fn new() -> Result<Self, ClipboardError> {
        Err(ClipboardError::PlatformError(
            "Linux clipboard backend is not yet implemented".to_string(),
        ))
    }
}

#[async_trait]
impl PlatformClipboard for LinuxClipboard {
    fn register_listener(&self, _callback: ClipboardCallback) -> Result<(), ClipboardError> {
        Err(ClipboardError::PlatformError(
            "Linux clipboard listener is not yet implemented".to_string(),
        ))
    }

    async fn get_content(&self) -> Result<ClipboardContent, ClipboardError> {
        Err(ClipboardError::PlatformError(
            "Linux clipboard get_content is not yet implemented".to_string(),
        ))
    }

    async fn set_content(&self, _content: ClipboardContent) -> Result<(), ClipboardError> {
        Err(ClipboardError::PlatformError(
            "Linux clipboard set_content is not yet implemented".to_string(),
        ))
    }

    fn get_active_window_info(&self) -> Result<WindowMetadata, ClipboardError> {
        Err(ClipboardError::PlatformError(
            "Linux active window detection is not yet implemented".to_string(),
        ))
    }

    async fn clear(&self) -> Result<(), ClipboardError> {
        Err(ClipboardError::PlatformError(
            "Linux clipboard clear is not yet implemented".to_string(),
        ))
    }
}
