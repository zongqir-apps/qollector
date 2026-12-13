use serde_json::{json, Value};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::{oneshot, Mutex};
use warp::http::StatusCode;
use warp::{Filter, Reply};

use super::config::{McpConfig, McpMode};
use super::lock_file::LockFile;
use super::protocol::{McpRequest, McpResponse};
use super::tools::{ClipboardTools, ToolError};
use crate::core::app_lock::AppLockState;
use crate::core::clipboard_manager::ClipboardManager;

const MCP_MAX_BODY_BYTES: u64 = 1024 * 1024; // 1 MiB cap against localhost memory exhaustion

/// Validate that the HTTP `Host` header strictly targets loopback on the active MCP port
/// (prevents DNS rebinding attacks from browser pages).
pub(crate) fn is_allowed_host_header(host: Option<&str>, port: u16) -> bool {
    let Some(raw) = host else {
        return false;
    };
    let normalized = raw.trim().to_ascii_lowercase();
    normalized == format!("127.0.0.1:{}", port)
        || normalized == format!("localhost:{}", port)
        || normalized == format!("[::1]:{}", port)
}

/// Reject any non-empty `Origin` header so web pages cannot invoke or probe the local MCP server.
pub(crate) fn is_forbidden_origin(origin: Option<&str>) -> bool {
    origin.map(|o| !o.trim().is_empty()).unwrap_or(false)
}

/// Constant-time comparison of `Authorization: Bearer <token>` against the configured MCP token.
pub(crate) fn verify_bearer_token(auth_header: Option<&str>, expected_token: &str) -> bool {
    let expected = expected_token.trim();
    if expected.is_empty() {
        return false;
    }
    let Some(header) = auth_header else {
        return false;
    };
    let trimmed = header.trim();
    let Some(prefix_end) = trimmed.get(..7) else {
        return false;
    };
    if !prefix_end.eq_ignore_ascii_case("bearer ") {
        return false;
    }
    let provided = trimmed[7..].trim();
    if provided.is_empty() {
        return false;
    }
    // Hash both inputs with BLAKE3 (fixed 32 bytes) and XOR-fold so neither length nor prefix leaks.
    let provided_hash = blake3::hash(provided.as_bytes());
    let expected_hash = blake3::hash(expected.as_bytes());
    let mut diff = 0u8;
    for (a, b) in provided_hash
        .as_bytes()
        .iter()
        .zip(expected_hash.as_bytes().iter())
    {
        diff |= a ^ b;
    }
    diff == 0
}

fn json_status_reply(status: StatusCode, payload: &impl serde::Serialize) -> warp::reply::Response {
    warp::reply::with_status(warp::reply::json(payload), status).into_response()
}

/// MCP 服务器
pub struct McpServer {
    config: Arc<Mutex<McpConfig>>,
    _clipboard_manager: Arc<ClipboardManager>,
    app_lock_state: Arc<AppLockState>,
    tools: ClipboardTools,
    shutdown_tx: Arc<Mutex<Option<oneshot::Sender<()>>>>,
    current_port: Arc<Mutex<Option<u16>>>,
    lock_file: Arc<Mutex<Option<LockFile>>>,
    stopped: Arc<std::sync::atomic::AtomicBool>,
    app_dir: PathBuf,
}

impl McpServer {
    pub fn new(
        config: Arc<Mutex<McpConfig>>,
        clipboard_manager: Arc<ClipboardManager>,
        app_lock_state: Arc<AppLockState>,
        app_dir: PathBuf,
    ) -> Self {
        let tools = ClipboardTools::new(clipboard_manager.clone());
        Self {
            config,
            _clipboard_manager: clipboard_manager,
            app_lock_state,
            tools,
            shutdown_tx: Arc::new(Mutex::new(None)),
            current_port: Arc::new(Mutex::new(None)),
            lock_file: Arc::new(Mutex::new(None)),
            stopped: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            app_dir,
        }
    }

    /// 启动 MCP 服务器
    pub async fn start(&self) -> Result<(), String> {
        if self.stopped.load(std::sync::atomic::Ordering::SeqCst) {
            return Ok(());
        }
        let config = self.config.lock().await;
        if !config.enabled {
            return Ok(());
        }

        let mode = config.mode.clone();
        let mut port = config.port.unwrap_or(38470);
        drop(config);

        match mode {
            McpMode::Http => {
                let mut attempts = 0usize;
                let max_attempts = 5usize;

                loop {
                    if self.stopped.load(std::sync::atomic::Ordering::SeqCst) {
                        return Ok(());
                    }
                    println!("[MCP] 尝试启动 HTTP 服务器 (端口: {})", port);

                    match self.try_start_http_server(port).await {
                        Ok(()) => {
                            if self.stopped.load(std::sync::atomic::Ordering::SeqCst) {
                                self.shutdown().await;
                                return Ok(());
                            }
                            {
                                let mut cfg = self.config.lock().await;
                                cfg.port = Some(port);
                            }

                            {
                                // Drop any previous LockFile BEFORE creating the new one so the old
                                // destructor cannot race with the newly created lock file.
                                let mut lock_file = self.lock_file.lock().await;
                                *lock_file = None;
                                match LockFile::new(&self.app_dir, port) {
                                    Ok(lock) => {
                                        *lock_file = Some(lock);
                                    }
                                    Err(e) => {
                                        eprintln!("[MCP] 创建锁文件失败: {}", e);
                                    }
                                }
                            }

                            println!("[MCP] HTTP 服务器成功启动在端口: {}", port);
                            return Ok(());
                        }
                        Err(e) if attempts < max_attempts => {
                            println!("[MCP] 端口 {} 绑定失败: {}，尝试下一个端口...", port, e);
                            let Some(next_port) = port.checked_add(1) else {
                                return Err(format!(
                                    "无法启动 MCP 服务器: 端口 {} 已达上限 ({})",
                                    port, e
                                ));
                            };
                            port = next_port;
                            attempts += 1;
                        }
                        Err(e) => {
                            return Err(format!("无法启动 MCP 服务器: {}", e));
                        }
                    }
                }
            }
            McpMode::Stdio => Err("GUI 应用不支持 stdio 模式，请使用 HTTP 模式".to_string()),
        }
    }

    /// Atomically bind and spawn the HTTP server via `try_bind_with_graceful_shutdown`
    /// (zero TOCTOU race and zero panic on bind errors).
    async fn try_start_http_server(&self, port: u16) -> Result<(), String> {
        let tools = self.tools.clone();
        let config_for_auth = self.config.clone();
        let app_lock_for_mcp = self.app_lock_state.clone();

        // POST /mcp - validate Host/Origin/enabled/Bearer/AppLock BEFORE parsing JSON body
        let mcp_route = warp::path("mcp")
            .and(warp::post())
            .and(warp::header::optional::<String>("host"))
            .and(warp::header::optional::<String>("origin"))
            .and(warp::header::optional::<String>("authorization"))
            .and(warp::body::content_length_limit(MCP_MAX_BODY_BYTES))
            .and(warp::body::bytes())
            .and_then(
                move |host: Option<String>,
                      origin: Option<String>,
                      auth: Option<String>,
                      raw_body: warp::hyper::body::Bytes| {
                    let tools = tools.clone();
                    let config_for_auth = config_for_auth.clone();
                    let app_lock = app_lock_for_mcp.clone();
                    async move {
                        if !is_allowed_host_header(host.as_deref(), port) {
                            let err = McpResponse::error(
                                None,
                                -32003,
                                "Forbidden Host header".to_string(),
                            );
                            return Ok::<_, warp::Rejection>(json_status_reply(
                                StatusCode::FORBIDDEN,
                                &err,
                            ));
                        }
                        if is_forbidden_origin(origin.as_deref()) {
                            let err = McpResponse::error(
                                None,
                                -32003,
                                "Cross-origin requests are not allowed".to_string(),
                            );
                            return Ok(json_status_reply(StatusCode::FORBIDDEN, &err));
                        }

                        let (enabled, expected_token) = {
                            let cfg = config_for_auth.lock().await;
                            (cfg.enabled, cfg.auth_token.clone())
                        };
                        if !enabled {
                            let err = McpResponse::error(
                                None,
                                -32004,
                                "MCP service is disabled".to_string(),
                            );
                            return Ok(json_status_reply(StatusCode::SERVICE_UNAVAILABLE, &err));
                        }
                        if !verify_bearer_token(auth.as_deref(), &expected_token) {
                            let err = McpResponse::error(
                                None,
                                -32001,
                                "Unauthorized: valid Bearer token required".to_string(),
                            );
                            return Ok(json_status_reply(StatusCode::UNAUTHORIZED, &err));
                        }

                        if app_lock.is_locked() {
                            let err = McpResponse::error(
                                None,
                                -32002,
                                "Application is locked".to_string(),
                            );
                            return Ok(json_status_reply(StatusCode::LOCKED, &err));
                        }

                        let request: McpRequest = match serde_json::from_slice(&raw_body) {
                            Ok(req) => req,
                            Err(e) => {
                                let err = McpResponse::error(
                                    None,
                                    -32700,
                                    format!("Parse error: {}", e),
                                );
                                return Ok(json_status_reply(StatusCode::BAD_REQUEST, &err));
                            }
                        };

                        // Per JSON-RPC 2.0 §4.1 and MCP Streamable HTTP, notifications (`id` omitted)
                        // must not produce a JSON-RPC response body; return 202 Accepted.
                        if request.id.is_none() {
                            return Ok(warp::reply::with_status(
                                warp::reply::reply(),
                                StatusCode::ACCEPTED,
                            )
                            .into_response());
                        }

                        let request_id = request.id.clone();
                        match Self::handle_request_static(request, tools).await {
                            Ok(response) => Ok(json_status_reply(StatusCode::OK, &response)),
                            Err(e) => {
                                let error_response = McpResponse::error(request_id, -32603, e);
                                Ok(json_status_reply(
                                    StatusCode::INTERNAL_SERVER_ERROR,
                                    &error_response,
                                ))
                            }
                        }
                    }
                },
            );

        // GET /health - Host + Origin restricted local health check
        let health_route = warp::path("health")
            .and(warp::get())
            .and(warp::header::optional::<String>("host"))
            .and(warp::header::optional::<String>("origin"))
            .map(move |host: Option<String>, origin: Option<String>| {
                if !is_allowed_host_header(host.as_deref(), port)
                    || is_forbidden_origin(origin.as_deref())
                {
                    return json_status_reply(
                        StatusCode::FORBIDDEN,
                        &json!({ "error": "forbidden" }),
                    );
                }
                json_status_reply(StatusCode::OK, &json!({ "status": "ok" }))
            });

        let routes = mcp_route.or(health_route);
        let addr: SocketAddr = ([127, 0, 0, 1], port).into();
        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

        let (_bound_addr, server) = warp::serve(routes)
            .try_bind_with_graceful_shutdown(addr, async {
                shutdown_rx.await.ok();
                println!("[MCP] 收到关闭信号，正在优雅关闭服务器...");
            })
            .map_err(|e| e.to_string())?;

        // Store shutdown handle & port ONLY after bind succeeded
        {
            let mut tx = self.shutdown_tx.lock().await;
            *tx = Some(shutdown_tx);
        }
        {
            let mut port_lock = self.current_port.lock().await;
            *port_lock = Some(port);
        }

        println!("[MCP] HTTP 服务器监听: http://{}", addr);

        tokio::spawn(async move {
            server.await;
            println!("[MCP] 服务器已完全关闭");
        });

        Ok(())
    }

    /// 优雅关闭服务器
    pub async fn shutdown(&self) {
        self.stopped.store(true, std::sync::atomic::Ordering::SeqCst);
        println!("[MCP] 开始关闭 MCP 服务器...");

        // Take and fire shutdown handle, then release lock BEFORE sleeping.
        let sender = {
            let mut tx = self.shutdown_tx.lock().await;
            tx.take()
        };
        if let Some(sender) = sender {
            let _ = sender.send(());
            println!("[MCP] 已发送关闭信号");
        }

        // 等待端口释放
        tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;

        // 清除锁文件
        let mut lock_file = self.lock_file.lock().await;
        if lock_file.take().is_some() {
            println!("[MCP] 锁文件已清理");
        }

        // 清除端口记录
        let mut port_lock = self.current_port.lock().await;
        if let Some(port) = port_lock.take() {
            println!("[MCP] 端口 {} 已释放", port);
        }

        println!("[MCP] MCP 服务器已完全关闭");
    }

    /// 获取当前运行端口
    pub async fn get_current_port(&self) -> Option<u16> {
        let port_lock = self.current_port.lock().await;
        *port_lock
    }

    /// 处理 MCP 请求（静态方法）
    async fn handle_request_static(
        request: McpRequest,
        tools: ClipboardTools,
    ) -> Result<McpResponse, String> {
        match request.method.as_str() {
            "initialize" => Self::handle_initialize_static(request.id).await,
            "notifications/initialized" | "ping" => Ok(McpResponse::success(request.id, json!({}))),
            "tools/list" => Self::handle_tools_list_static(request.id, tools).await,
            "tools/call" => Self::handle_tools_call_static(request.id, request.params, tools).await,
            _ => Ok(McpResponse::error(
                request.id,
                -32601,
                format!("方法未找到: {}", request.method),
            )),
        }
    }

    /// 处理初始化请求
    async fn handle_initialize_static(id: Option<Value>) -> Result<McpResponse, String> {
        let result = json!({
            "protocolVersion": "2024-11-05",
            "capabilities": {
                "tools": {}
            },
            "serverInfo": {
                "name": "qollect-mcp",
                "version": env!("CARGO_PKG_VERSION")
            }
        });
        Ok(McpResponse::success(id, result))
    }

    /// 处理工具列表请求
    async fn handle_tools_list_static(
        id: Option<Value>,
        tools: ClipboardTools,
    ) -> Result<McpResponse, String> {
        let tool_list = tools.list_tools();
        let result = json!({ "tools": tool_list });
        Ok(McpResponse::success(id, result))
    }

    /// 处理工具调用请求
    async fn handle_tools_call_static(
        id: Option<Value>,
        params: Option<Value>,
        tools: ClipboardTools,
    ) -> Result<McpResponse, String> {
        let Some(params) = params else {
            return Ok(McpResponse::error(id, -32602, "缺少参数".to_string()));
        };
        let Some(tool_name) = params.get("name").and_then(|v| v.as_str()) else {
            return Ok(McpResponse::error(id, -32602, "缺少工具名称".to_string()));
        };
        let arguments = params
            .get("arguments")
            .cloned()
            .unwrap_or_else(|| json!({}));

        match tools.call_tool(tool_name, arguments).await {
            Ok(result) => {
                let text = serde_json::to_string(&result).unwrap_or_else(|_| "{}".to_string());
                Ok(McpResponse::success(
                    id,
                    json!({
                        "content": [{ "type": "text", "text": text }],
                        "isError": false
                    }),
                ))
            }
            Err(ToolError::InvalidArguments(msg)) => Ok(McpResponse::error(id, -32602, msg)),
            Err(ToolError::NotFound(name)) => Ok(McpResponse::error(
                id,
                -32004,
                format!("工具未找到: {}", name),
            )),
            Err(ToolError::ExecutionFailed(msg)) => Ok(McpResponse::error(id, -32000, msg)),
        }
    }
}

/// 实现 Drop trait，确保资源释放
impl Drop for McpServer {
    fn drop(&mut self) {
        println!("[MCP] McpServer 正在销毁，触发清理逻辑...");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_host_origin_and_bearer_token_checks() {
        assert!(is_allowed_host_header(Some("127.0.0.1:38470"), 38470));
        assert!(is_allowed_host_header(Some("LOCALHOST:38470"), 38470));
        assert!(is_allowed_host_header(Some("[::1]:38470"), 38470));
        assert!(!is_allowed_host_header(Some("evil.example:38470"), 38470));
        assert!(!is_allowed_host_header(Some("127.0.0.1:9999"), 38470));
        assert!(!is_allowed_host_header(None, 38470));

        assert!(!is_forbidden_origin(None));
        assert!(!is_forbidden_origin(Some("   ")));
        assert!(is_forbidden_origin(Some("https://evil.example")));
        assert!(is_forbidden_origin(Some("http://localhost:3000")));

        let token = "a".repeat(64);
        assert!(verify_bearer_token(Some(&format!("Bearer {}", token)), &token));
        assert!(verify_bearer_token(Some(&format!("bearer  {} ", token)), &token));
        assert!(!verify_bearer_token(Some("Bearer wrong"), &token));
        assert!(!verify_bearer_token(Some(&token), &token));
        assert!(!verify_bearer_token(None, &token));
        assert!(!verify_bearer_token(Some("Bearer anything"), ""));
    }
}
