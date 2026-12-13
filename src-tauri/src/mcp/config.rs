use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::OsRng;
use serde::{Deserialize, Serialize};

pub fn generate_mcp_auth_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// MCP 配置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpConfig {
    /// 是否启用 MCP 服务器
    pub enabled: bool,
    /// 服务器端口 (stdio 模式不需要)
    pub port: Option<u16>,
    /// 通信模式: stdio 或 http
    pub mode: McpMode,
    /// Local HTTP Bearer authentication token (auto-generated CSPRNG hex).
    /// Must default to empty string so `ensure_auth_token()` detects missing tokens on upgrade
    /// and first run and persists them to SQLite instead of rotating every restart.
    #[serde(default)]
    pub auth_token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum McpMode {
    Stdio, // 标准输入输出
    Http,  // HTTP 服务器 (未来扩展)
}

impl Default for McpConfig {
    fn default() -> Self {
        Self {
            enabled: false,      // 默认关闭（Beta）
            port: Some(38470),   // 更偏门的默认端口
            mode: McpMode::Http, // 默认 HTTP 模式
            auth_token: String::new(),
        }
    }
}

impl McpConfig {
    /// Ensure `auth_token` is populated with a high-entropy CSPRNG token.
    /// Returns `true` if a new token was generated and should be persisted.
    pub fn ensure_auth_token(&mut self) -> bool {
        if self.auth_token.trim().len() < 32 {
            self.auth_token = generate_mcp_auth_token();
            return true;
        }
        false
    }
}
