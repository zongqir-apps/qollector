use crate::core::models::{ClipboardContent, WindowMetadata};
use async_trait::async_trait;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};

static IGNORE_SENSITIVE_CLIPBOARD: AtomicBool = AtomicBool::new(true);

/// Synchronize the user's "ignore password-manager / sensitive clipboard formats" preference
/// for zero-latency synchronous checks inside OS clipboard listeners (no DB/async TOCTOU window).
pub fn set_ignore_sensitive_clipboard(enabled: bool) {
    IGNORE_SENSITIVE_CLIPBOARD.store(enabled, Ordering::Relaxed);
}

pub fn should_ignore_sensitive_clipboard() -> bool {
    IGNORE_SENSITIVE_CLIPBOARD.load(Ordering::Relaxed)
}

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;
pub type ClipboardCallback = Box<
    dyn Fn(ClipboardContent, WindowMetadata) -> BoxFuture<'static, Result<(), ClipboardError>>
        + Send
        + Sync
        + 'static,
>;

#[async_trait]
pub trait PlatformClipboard: Send + Sync {
    fn register_listener(&self, callback: ClipboardCallback) -> Result<(), ClipboardError>;

    async fn get_content(&self) -> Result<ClipboardContent, ClipboardError>;

    async fn set_content(&self, content: ClipboardContent) -> Result<(), ClipboardError>;

    fn get_active_window_info(&self) -> Result<WindowMetadata, ClipboardError>;

    async fn clear(&self) -> Result<(), ClipboardError>;

    fn is_sensitive_content(&self) -> bool {
        false
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ClipboardError {
    #[error("Failed to access clipboard: {0}")]
    AccessError(String),

    #[error("Unsupported content type")]
    UnsupportedType,

    #[error("Platform error: {0}")]
    PlatformError(String),
}
