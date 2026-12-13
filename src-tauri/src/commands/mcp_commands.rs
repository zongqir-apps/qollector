use std::path::PathBuf;
use std::sync::Arc;
use tauri::State;
use tokio::sync::Mutex;

use crate::core::app_lock::AppLockState;
use crate::core::clipboard_manager::ClipboardManager;
use crate::mcp::{McpConfig, McpServer};
use crate::repository::config_repo::ConfigRepository;

/// MCP 状态
pub struct McpState {
    pub config: Arc<Mutex<McpConfig>>,
    pub config_repo: Arc<ConfigRepository>,
    pub server: Arc<Mutex<Option<Arc<McpServer>>>>,
    pub lifecycle_lock: Arc<Mutex<()>>,
    pub clipboard_manager: Arc<ClipboardManager>,
    pub lock_state: Arc<AppLockState>,
    pub app_dir: PathBuf,
}

/// 获取 MCP 配置
#[tauri::command]
pub async fn get_mcp_config(state: State<'_, McpState>) -> Result<McpConfig, String> {
    let config = state.config.lock().await;
    Ok(config.clone())
}

/// 获取 MCP 实际运行端口
#[tauri::command]
pub async fn get_mcp_port(state: State<'_, McpState>) -> Result<u16, String> {
    let server = state.server.lock().await.clone();
    if let Some(srv) = server {
        if let Some(port) = srv.get_current_port().await {
            return Ok(port);
        }
    }
    let config = state.config.lock().await;
    Ok(config.port.unwrap_or(38470))
}

/// 更新 MCP 配置（热启停 / 端口热切换）
#[tauri::command]
pub async fn update_mcp_config(
    mut config: McpConfig,
    state: State<'_, McpState>,
) -> Result<(), String> {
    let _lifecycle = state.lifecycle_lock.lock().await;

    let prev_config = {
        let mut current_config = state.config.lock().await;
        let prev = current_config.clone();
        if config.auth_token.trim().len() < 32 {
            if current_config.auth_token.trim().len() >= 32 {
                config.auth_token = current_config.auth_token.clone();
            } else {
                config.ensure_auth_token();
            }
        }
        *current_config = config.clone();
        prev
    };

    // 持久化到数据库
    if let Err(e) = state.config_repo.save_mcp_config(&config).await {
        *state.config.lock().await = prev_config;
        return Err(format!("保存配置失败: {}", e));
    }

    let active_server = state.server.lock().await.clone();
    if !config.enabled {
        let old = state.server.lock().await.take();
        if let Some(srv) = old {
            srv.shutdown().await;
        }
        return Ok(());
    }

    let is_actually_listening = match &active_server {
        Some(srv) => srv.get_current_port().await.is_some(),
        None => false,
    };
    let needs_restart = !is_actually_listening
        || !prev_config.enabled
        || prev_config.port != config.port
        || prev_config.mode != config.mode;
    if needs_restart {
        let old = state.server.lock().await.take();
        if let Some(srv) = old {
            srv.shutdown().await;
        }

        let new_server = Arc::new(McpServer::new(
            state.config.clone(),
            state.clipboard_manager.clone(),
            state.lock_state.clone(),
            state.app_dir.clone(),
        ));
        if let Err(err) = new_server.start().await {
            // Roll back enabled state so UI & SQLite do not falsely claim MCP is running.
            let mut failed_config = config.clone();
            failed_config.enabled = false;
            *state.config.lock().await = failed_config.clone();
            let _ = state.config_repo.save_mcp_config(&failed_config).await;
            return Err(format!("MCP 服务启动失败: {}", err));
        }

        let effective_config = state.config.lock().await.clone();
        if effective_config.port != config.port {
            let _ = state.config_repo.save_mcp_config(&effective_config).await;
        }

        *state.server.lock().await = Some(new_server);
    }

    Ok(())
}

/// 测试 MCP 连接（校验配置已启用且本地监听器真实在跑）
#[tauri::command]
pub async fn test_mcp_connection(state: State<'_, McpState>) -> Result<String, String> {
    let enabled = state.config.lock().await.enabled;
    if !enabled {
        return Err("MCP 服务未启用".to_string());
    }
    let server = state.server.lock().await.clone();
    if let Some(srv) = server {
        if let Some(port) = srv.get_current_port().await {
            return Ok(format!(
                "MCP 服务运行中 (http://127.0.0.1:{}/mcp)",
                port
            ));
        }
    }
    Err("MCP 服务已启用但尚未监听端口，请重新保存配置或检查端口占用".to_string())
}

/// 关闭 MCP 服务器
#[tauri::command]
pub async fn shutdown_mcp_server(state: State<'_, McpState>) -> Result<(), String> {
    let _lifecycle = state.lifecycle_lock.lock().await;
    let old = state.server.lock().await.take();
    if let Some(server) = old {
        server.shutdown().await;
        Ok(())
    } else {
        Err("MCP 服务器未运行".to_string())
    }
}

/// 获取 MCP 服务器当前端口
#[tauri::command]
pub async fn get_mcp_current_port(state: State<'_, McpState>) -> Result<Option<u16>, String> {
    let server = state.server.lock().await.clone();
    if let Some(server) = server {
        Ok(server.get_current_port().await)
    } else {
        Ok(None)
    }
}
