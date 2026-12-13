use super::clipboard_trait::{ClipboardCallback, ClipboardError, PlatformClipboard};
use crate::core::models::{ClipboardContent, WindowMetadata};
use async_trait::async_trait;
use parking_lot::Mutex;
use std::borrow::Cow;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::Duration;

static LINUX_LISTENER_STOP: AtomicBool = AtomicBool::new(false);

pub fn stop_linux_clipboard_listener() {
    LINUX_LISTENER_STOP.store(true, Ordering::SeqCst);
}

fn hash_text(text: &str) -> String {
    format!("text:{}", blake3::hash(text.as_bytes()).to_hex())
}

fn hash_rgba_image(width: u32, height: u32, rgba: &[u8]) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(&width.to_le_bytes());
    hasher.update(&height.to_le_bytes());
    hasher.update(rgba);
    format!("img:{}", hasher.finalize().to_hex())
}

enum ClipboardOp {
    Read(mpsc::SyncSender<Result<Option<(ClipboardContent, String)>, ClipboardError>>),
    SetText {
        text: String,
        reply: mpsc::SyncSender<Result<(), ClipboardError>>,
    },
    SetImage {
        width: usize,
        height: usize,
        rgba: Vec<u8>,
        reply: mpsc::SyncSender<Result<(), ClipboardError>>,
    },
    Clear(mpsc::SyncSender<Result<(), ClipboardError>>),
}

fn read_from_clipboard(
    cb: &mut arboard::Clipboard,
) -> Result<Option<(ClipboardContent, String)>, ClipboardError> {
    // Image-First policy (matches Windows and macOS implementations so screenshots
    // with alternate text/URI targets are not misclassified as plain text).
    if let Ok(img) = cb.get_image() {
        let width = u32::try_from(img.width).unwrap_or(0);
        let height = u32::try_from(img.height).unwrap_or(0);
        let rgba = img.bytes.into_owned();
        // Reject pathological images > 64MB raw RGBA to prevent OOM.
        if width > 0 && height > 0 && rgba.len() <= 64 * 1024 * 1024 {
            let hash = hash_rgba_image(width, height, &rgba);
            if let Some(buffer) = image::RgbaImage::from_raw(width, height, rgba) {
                let mut png_bytes = Vec::new();
                let dynamic = image::DynamicImage::ImageRgba8(buffer);
                if dynamic
                    .write_to(
                        &mut std::io::Cursor::new(&mut png_bytes),
                        image::ImageFormat::Png,
                    )
                    .is_ok()
                    && !png_bytes.is_empty()
                {
                    return Ok(Some((ClipboardContent::Image(png_bytes), hash)));
                }
            }
        }
    }

    if let Ok(text) = cb.get_text() {
        if !text.is_empty() {
            let hash = hash_text(&text);
            return Ok(Some((
                ClipboardContent::Text {
                    plain: text,
                    raw_formats: None,
                },
                hash,
            )));
        }
    }

    Ok(None)
}

fn spawn_clipboard_worker() -> Result<mpsc::Sender<ClipboardOp>, ClipboardError> {
    let (tx, rx) = mpsc::channel::<ClipboardOp>();
    std::thread::Builder::new()
        .name("qollect-linux-clipboard-io".to_string())
        .spawn(move || {
            // Keep `arboard::Clipboard` alive on this dedicated thread so X11 selection
            // ownership persists across `set_content` calls and `!Send` backends stay thread-local.
            let mut clipboard: Option<arboard::Clipboard> = None;

            while let Ok(op) = rx.recv() {
                if clipboard.is_none() {
                    match arboard::Clipboard::new() {
                        Ok(cb) => clipboard = Some(cb),
                        Err(e) => {
                            let err = ClipboardError::PlatformError(format!(
                                "arboard init failed: {}",
                                e
                            ));
                            match op {
                                ClipboardOp::Read(reply) => {
                                    let _ = reply.send(Err(err));
                                }
                                ClipboardOp::SetText { reply, .. }
                                | ClipboardOp::SetImage { reply, .. }
                                | ClipboardOp::Clear(reply) => {
                                    let _ = reply.send(Err(err));
                                }
                            }
                            continue;
                        }
                    }
                }

                let cb = clipboard.as_mut().expect("clipboard initialized");
                match op {
                    ClipboardOp::Read(reply) => {
                        let res = read_from_clipboard(cb);
                        if res.is_err() {
                            clipboard = None;
                        }
                        let _ = reply.send(res);
                    }
                    ClipboardOp::SetText { text, reply } => {
                        let res = cb.set_text(text).map_err(|e| {
                            ClipboardError::PlatformError(format!("arboard set_text failed: {}", e))
                        });
                        if res.is_err() {
                            clipboard = None;
                        }
                        let _ = reply.send(res);
                    }
                    ClipboardOp::SetImage {
                        width,
                        height,
                        rgba,
                        reply,
                    } => {
                        let img_data = arboard::ImageData {
                            width,
                            height,
                            bytes: Cow::Owned(rgba),
                        };
                        let res = cb.set_image(img_data).map_err(|e| {
                            ClipboardError::PlatformError(format!(
                                "arboard set_image failed: {}",
                                e
                            ))
                        });
                        if res.is_err() {
                            clipboard = None;
                        }
                        let _ = reply.send(res);
                    }
                    ClipboardOp::Clear(reply) => {
                        let res = cb.clear().map_err(|e| {
                            ClipboardError::PlatformError(format!("arboard clear failed: {}", e))
                        });
                        if res.is_err() {
                            clipboard = None;
                        }
                        let _ = reply.send(res);
                    }
                }
            }
        })
        .map_err(|e| {
            ClipboardError::PlatformError(format!("spawn linux clipboard io thread: {}", e))
        })?;
    Ok(tx)
}

fn dispatch_op<T>(
    worker_tx: &Arc<Mutex<Option<mpsc::Sender<ClipboardOp>>>>,
    make_op: impl FnOnce(mpsc::SyncSender<Result<T, ClipboardError>>) -> ClipboardOp,
) -> Result<T, ClipboardError> {
    let (reply_tx, reply_rx) = mpsc::sync_channel(1);
    let op = make_op(reply_tx);

    let sender = {
        let mut guard = worker_tx.lock();
        if guard.is_none() {
            *guard = Some(spawn_clipboard_worker()?);
        }
        guard.as_ref().expect("worker sender initialized").clone()
    };

    if sender.send(op).is_err() {
        let mut guard = worker_tx.lock();
        *guard = None;
        return Err(ClipboardError::PlatformError(
            "linux clipboard worker disconnected".to_string(),
        ));
    }

    reply_rx.recv().map_err(|_| {
        ClipboardError::PlatformError("linux clipboard worker dropped reply".to_string())
    })?
}

pub struct LinuxClipboard {
    worker_tx: Arc<Mutex<Option<mpsc::Sender<ClipboardOp>>>>,
    last_written_hash: Arc<Mutex<Option<String>>>,
    listener_started: Arc<AtomicBool>,
}

impl LinuxClipboard {
    pub fn new() -> Result<Self, ClipboardError> {
        Ok(Self {
            worker_tx: Arc::new(Mutex::new(None)),
            last_written_hash: Arc::new(Mutex::new(None)),
            listener_started: Arc::new(AtomicBool::new(false)),
        })
    }

    fn read_clipboard_sync(
        worker_tx: &Arc<Mutex<Option<mpsc::Sender<ClipboardOp>>>>,
    ) -> Result<Option<(ClipboardContent, String)>, ClipboardError> {
        dispatch_op(worker_tx, ClipboardOp::Read)
    }
}

#[async_trait]
impl PlatformClipboard for LinuxClipboard {
    fn register_listener(&self, callback: ClipboardCallback) -> Result<(), ClipboardError> {
        if self.listener_started.swap(true, Ordering::SeqCst) {
            return Ok(());
        }

        let rt_handle = match tokio::runtime::Handle::try_current() {
            Ok(handle) => handle,
            Err(e) => {
                self.listener_started.store(false, Ordering::SeqCst);
                return Err(ClipboardError::PlatformError(format!(
                    "tokio runtime unavailable for linux clipboard listener: {}",
                    e
                )));
            }
        };

        LINUX_LISTENER_STOP.store(false, Ordering::SeqCst);
        let worker_tx = self.worker_tx.clone();
        let last_written_hash = self.last_written_hash.clone();
        let listener_started = self.listener_started.clone();

        if let Err(e) = std::thread::Builder::new()
            .name("qollect-linux-clipboard".to_string())
            .spawn(move || {
                let mut last_seen_hash: Option<String> = None;
                // Prime initial snapshot so pre-existing clipboard content is not re-captured on startup.
                if let Ok(Some((_, initial_hash))) = Self::read_clipboard_sync(&worker_tx) {
                    last_seen_hash = Some(initial_hash);
                }

                while !LINUX_LISTENER_STOP.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(250));
                    if LINUX_LISTENER_STOP.load(Ordering::SeqCst) {
                        break;
                    }

                    let Ok(Some((content, hash))) = Self::read_clipboard_sync(&worker_tx) else {
                        continue;
                    };

                    if last_seen_hash.as_deref() == Some(hash.as_str()) {
                        continue;
                    }
                    last_seen_hash = Some(hash.clone());

                    let skip_self = {
                        let mut written = last_written_hash.lock();
                        if written.as_deref() == Some(hash.as_str()) {
                            *written = None;
                            true
                        } else {
                            false
                        }
                    };
                    if skip_self {
                        continue;
                    }

                    let metadata = WindowMetadata {
                        source_app: "Linux".to_string(),
                        window_title: String::new(),
                        source_url: None,
                        is_self: false,
                    };
                    let fut = callback(content, metadata);
                    let _ = rt_handle.block_on(fut);
                }

                listener_started.store(false, Ordering::SeqCst);
            })
        {
            self.listener_started.store(false, Ordering::SeqCst);
            return Err(ClipboardError::PlatformError(format!(
                "spawn linux clipboard thread: {}",
                e
            )));
        }

        Ok(())
    }

    async fn get_content(&self) -> Result<ClipboardContent, ClipboardError> {
        let worker_tx = self.worker_tx.clone();
        tokio::task::spawn_blocking(move || match Self::read_clipboard_sync(&worker_tx)? {
            Some((content, _)) => Ok(content),
            None => Err(ClipboardError::UnsupportedType),
        })
        .await
        .map_err(|e| ClipboardError::PlatformError(format!("linux get_content join: {}", e)))?
    }

    async fn set_content(&self, content: ClipboardContent) -> Result<(), ClipboardError> {
        let worker_tx = self.worker_tx.clone();
        let last_written_hash = self.last_written_hash.clone();
        tokio::task::spawn_blocking(move || match content {
            ClipboardContent::Text { plain, .. } => {
                let hash = hash_text(&plain);
                *last_written_hash.lock() = Some(hash.clone());
                let res = dispatch_op(&worker_tx, |reply| ClipboardOp::SetText {
                    text: plain,
                    reply,
                });
                if res.is_err() {
                    let mut written = last_written_hash.lock();
                    if written.as_deref() == Some(hash.as_str()) {
                        *written = None;
                    }
                }
                res
            }
            ClipboardContent::File(paths) => {
                let hash = hash_text(&paths);
                *last_written_hash.lock() = Some(hash.clone());
                let res = dispatch_op(&worker_tx, |reply| ClipboardOp::SetText {
                    text: paths,
                    reply,
                });
                if res.is_err() {
                    let mut written = last_written_hash.lock();
                    if written.as_deref() == Some(hash.as_str()) {
                        *written = None;
                    }
                }
                res
            }
            ClipboardContent::Image(bytes) => {
                // Decode off the worker thread so polling/other ops are not stalled.
                let decoded = image::load_from_memory(&bytes).map_err(|e| {
                    ClipboardError::PlatformError(format!("decode image failed: {}", e))
                })?;
                let rgba = decoded.to_rgba8();
                let (width, height) = rgba.dimensions();
                let raw = rgba.into_raw();
                let hash = hash_rgba_image(width, height, &raw);
                *last_written_hash.lock() = Some(hash.clone());
                let res = dispatch_op(&worker_tx, |reply| ClipboardOp::SetImage {
                    width: width as usize,
                    height: height as usize,
                    rgba: raw,
                    reply,
                });
                if res.is_err() {
                    let mut written = last_written_hash.lock();
                    if written.as_deref() == Some(hash.as_str()) {
                        *written = None;
                    }
                }
                res
            }
        })
        .await
        .map_err(|e| ClipboardError::PlatformError(format!("linux set_content join: {}", e)))?
    }

    fn get_active_window_info(&self) -> Result<WindowMetadata, ClipboardError> {
        Ok(WindowMetadata {
            source_app: "Linux".to_string(),
            window_title: String::new(),
            source_url: None,
            is_self: false,
        })
    }

    async fn clear(&self) -> Result<(), ClipboardError> {
        let worker_tx = self.worker_tx.clone();
        tokio::task::spawn_blocking(move || dispatch_op(&worker_tx, ClipboardOp::Clear))
            .await
            .map_err(|e| ClipboardError::PlatformError(format!("linux clear join: {}", e)))?
    }
}
