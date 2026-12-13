use std::path::PathBuf;
use std::sync::mpsc;

use tauri::{AppHandle, WebviewWindow};

use drag::{start_drag, DragItem, DragMode, Image, Options};

use super::drag_out::{DragOutError, DragOutOperation, DragOutRequest, PlatformDragOut};

pub struct MacosDragOutBackend;

impl MacosDragOutBackend {
    pub fn new() -> Self {
        Self
    }
}

fn build_drag_preview_image() -> Image {
    // 1x1 transparent PNG.
    Image::Raw(vec![
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6,
        0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 218, 99, 252, 255, 159, 161,
        30, 0, 6, 131, 2, 127, 148, 221, 149, 53, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ])
}

impl PlatformDragOut for MacosDragOutBackend {
    fn start_file_drag(
        &self,
        app: AppHandle,
        window: WebviewWindow,
        request: DragOutRequest,
    ) -> Result<(), DragOutError> {
        if request.paths.is_empty() {
            return Err(DragOutError::EmptyPaths);
        }

        let mut valid_paths: Vec<PathBuf> = Vec::with_capacity(request.paths.len());
        for path in request.paths {
            if !path.exists() {
                return Err(DragOutError::MissingPath(path.display().to_string()));
            }
            let canonical_path = std::fs::canonicalize(&path).map_err(|e| {
                DragOutError::Native(format!(
                    "failed to canonicalize drag path {}: {e}",
                    path.display()
                ))
            })?;
            valid_paths.push(canonical_path);
        }

        let is_link = matches!(request.operation, DragOutOperation::Link);
        let mut created_session_dir: Option<PathBuf> = None;
        let drag_paths = if is_link {
            let temp_dir = std::env::temp_dir().join("qollect_drag_links");
            std::fs::create_dir_all(&temp_dir)
                .map_err(|e| DragOutError::Native(format!("create temp dir: {e}")))?;
            // Clean up expired symlink drag session directories (>24h)
            if let Ok(entries) = std::fs::read_dir(&temp_dir) {
                for entry in entries.flatten() {
                    if let Ok(meta) = entry.metadata() {
                        if let Ok(modified) = meta.modified() {
                            if let Ok(elapsed) = modified.elapsed() {
                                if elapsed.as_secs() > 24 * 60 * 60 {
                                    let _ = std::fs::remove_dir_all(entry.path());
                                }
                            }
                        }
                    }
                }
            }
            let session_dir = temp_dir.join(format!("links_{}", uuid::Uuid::new_v4().simple()));
            std::fs::create_dir_all(&session_dir)
                .map_err(|e| DragOutError::Native(format!("create session dir: {e}")))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&session_dir, std::fs::Permissions::from_mode(0o700));
            }
            created_session_dir = Some(session_dir.clone());
            let mut link_paths = Vec::with_capacity(valid_paths.len());
            let mut used_names = std::collections::HashSet::new();
            for path in &valid_paths {
                let raw_name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "item".to_string());
                let mut candidate = raw_name.clone();
                let mut suffix = 2usize;
                while !used_names.insert(candidate.to_ascii_lowercase()) {
                    candidate = format!("{}_{}", raw_name, suffix);
                    suffix += 1;
                }
                let link_path = session_dir.join(&candidate);
                if let Err(e) = std::os::unix::fs::symlink(path, &link_path) {
                    let _ = std::fs::remove_dir_all(&session_dir);
                    return Err(DragOutError::Native(format!("symlink: {e}")));
                }
                link_paths.push(link_path);
            }
            link_paths
        } else {
            valid_paths
        };

        let drag_mode = match request.operation {
            DragOutOperation::Copy | DragOutOperation::Link => DragMode::Copy,
            DragOutOperation::Move => DragMode::Move,
        };

        let (tx, rx) = mpsc::sync_channel::<Result<(), DragOutError>>(1);
        if let Err(e) = app.run_on_main_thread(move || {
            let options = Options {
                skip_animatation_on_cancel_or_failure: true,
                mode: drag_mode,
            };

            let result = start_drag(
                &window,
                DragItem::Files(drag_paths),
                build_drag_preview_image(),
                |_result, _cursor_position| {},
                options,
            )
            .map_err(|e| DragOutError::Native(e.to_string()));

            let _ = tx.send(result);
        }) {
            if let Some(dir) = created_session_dir {
                let _ = std::fs::remove_dir_all(dir);
            }
            return Err(DragOutError::MainThread(e.to_string()));
        }

        let drag_result = rx
            .recv()
            .map_err(|e| DragOutError::Native(format!("failed to receive drag result: {e}")));
        match drag_result {
            Ok(Ok(())) => Ok(()),
            Ok(Err(err)) => {
                if let Some(dir) = created_session_dir {
                    let _ = std::fs::remove_dir_all(dir);
                }
                Err(err)
            }
            Err(err) => {
                if let Some(dir) = created_session_dir {
                    let _ = std::fs::remove_dir_all(dir);
                }
                Err(err)
            }
        }
    }
}
