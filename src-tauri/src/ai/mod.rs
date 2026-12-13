use chrono::{Local, TimeZone, Timelike};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;
use std::time::Duration;
use thiserror::Error;

// System prompts configuration (embedded in EXE)
const SYSTEM_PROMPTS_JSON: &str = include_str!("../../prompts/ai_tag_generation.json");
const TIMELINE_PROMPTS_JSON: &str = include_str!("../../prompts/timeline_summary.json");
const MAX_AI_TAGS: usize = 20;
const MAX_AI_TAG_RESPONSE_TOKENS: u32 = 280;
const AI_REQUEST_MAX_ATTEMPTS: u32 = 3;
const MAX_AI_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const MAX_TRANSLATE_INPUT_CHARS: usize = 12_000;
const MAX_TIMELINE_SUMMARY_ITEMS: usize = 200;

/// Validate an AI/OCR OpenAI-compatible base URL:
/// - Rejects control chars, fragments (`#`), query strings (`?`), and embedded credentials.
/// - Requires `https://` for remote hosts; permits `http://` only for loopback hosts (e.g. Ollama).
/// - Blocks cloud metadata/link-local hosts and Qollect's default MCP port (38470).
pub fn validate_ai_base_url(raw: &str) -> Result<String, AIError> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(AIError::ConfigError("API base URL cannot be empty".to_string()));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err(AIError::ConfigError(
            "API base URL contains control characters".to_string(),
        ));
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|e| AIError::ConfigError(format!("Invalid API base URL: {}", e)))?;
    if parsed.fragment().is_some() || parsed.query().is_some() {
        return Err(AIError::ConfigError(
            "API base URL must not contain query parameters or '#' fragments".to_string(),
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AIError::ConfigError(
            "API base URL must not contain embedded credentials".to_string(),
        ));
    }

    let is_loopback = match parsed.host() {
        Some(url::Host::Ipv4(v4)) => {
            if crate::http_client::is_blocked_ipv4(v4) {
                return Err(AIError::ConfigError(
                    "Blocked unspecified, link-local, multicast, or cloud metadata endpoint"
                        .to_string(),
                ));
            }
            v4.is_loopback()
        }
        Some(url::Host::Ipv6(v6)) => {
            if crate::http_client::is_blocked_ipv6(v6) {
                return Err(AIError::ConfigError(
                    "Blocked unspecified, link-local, multicast, or cloud metadata endpoint"
                        .to_string(),
                ));
            }
            crate::http_client::is_loopback_ip(std::net::IpAddr::V6(v6))
        }
        Some(url::Host::Domain(domain)) => {
            if crate::http_client::is_blocked_metadata_domain(domain) {
                return Err(AIError::ConfigError(
                    "Blocked cloud metadata endpoint".to_string(),
                ));
            }
            let host = domain.trim_end_matches('.').to_ascii_lowercase();
            host == "localhost" || host.ends_with(".localhost")
        }
        None => {
            return Err(AIError::ConfigError(
                "API base URL must include a host".to_string(),
            ));
        }
    };

    match parsed.scheme() {
        "https" => {}
        "http" if is_loopback => {}
        "http" => {
            return Err(AIError::ConfigError(
                "Remote AI API endpoints must use https:// (http:// is allowed for localhost only)"
                    .to_string(),
            ));
        }
        other => {
            return Err(AIError::ConfigError(format!(
                "Unsupported API URL scheme: {}",
                other
            )));
        }
    }

    if is_loopback
        && parsed
            .port_or_known_default()
            .is_some_and(|p| (38470..=38475).contains(&p))
    {
        return Err(AIError::ConfigError(
            "Blocked internal Qollect MCP loopback port".to_string(),
        ));
    }

    Ok(parsed.as_str().trim_end_matches('/').to_string())
}

fn is_placeholder_ai_token(value: &str) -> bool {
    let lower = value.trim().to_ascii_lowercase();
    matches!(lower.as_str(), "" | "none" | "null" | "n/a" | "na" | "无")
}

fn parse_ai_tag_output(raw_text: &str) -> (Vec<String>, Option<String>, Option<String>, Vec<String>) {
    let normalized_lines: Vec<&str> = raw_text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("```"))
        .collect();

    let mut code_language: Option<String> = None;
    let mut ai_title: Option<String> = None;
    let mut ai_queries: Vec<String> = Vec::new();
    let mut tag_lines: Vec<String> = Vec::new();
    let mut fallback_lines: Vec<String> = Vec::new();
    let mut saw_structured_field = false;
    let mut expecting_tags_continuation = false;

    for line in normalized_lines {
        if let Some(lang_val) = strip_prefixed_value(line, "LANG") {
            saw_structured_field = true;
            expecting_tags_continuation = false;
            if code_language.is_none() {
                code_language =
                    normalize_optional_text(Some(lang_val)).map(|lang| lang.to_lowercase());
            }
            continue;
        }
        if let Some(title_val) = strip_prefixed_value(line, "TITLE") {
            saw_structured_field = true;
            expecting_tags_continuation = false;
            if ai_title.is_none() {
                ai_title = normalize_optional_text(Some(title_val));
            }
            continue;
        }

        if let Some(queries_part) = strip_prefixed_value(line, "QUERIES") {
            saw_structured_field = true;
            expecting_tags_continuation = false;
            let clean = queries_part.trim();
            if !is_placeholder_ai_token(clean) {
                ai_queries = clean
                    .split(&['|', ';', '；', '\n'][..])
                    .map(|s| {
                        s.trim()
                            .trim_matches(|c| matches!(c, '"' | '\'' | '`' | '*' | '-'))
                            .to_string()
                    })
                    .filter(|s| !is_placeholder_ai_token(s))
                    .collect();
            }
            continue;
        }

        if let Some(tags_part) = strip_prefixed_value(line, "TAGS") {
            saw_structured_field = true;
            let clean = tags_part.trim();
            if clean.is_empty() {
                expecting_tags_continuation = true;
            } else {
                expecting_tags_continuation = false;
                if !is_placeholder_ai_token(clean) {
                    tag_lines.push(clean.to_string());
                }
            }
            continue;
        }

        if expecting_tags_continuation {
            // Stay in continuation mode for multi-line bullet lists (`TAGS:\n- rust\n- tauri`)
            // until another recognized header is encountered; exit after a plain non-bullet line.
            let is_bullet_line = line.starts_with("- ")
                || line.starts_with("* ")
                || line.starts_with("• ");
            if !is_bullet_line {
                expecting_tags_continuation = false;
            }
            if !is_placeholder_ai_token(line) {
                tag_lines.push(line.to_string());
            }
            continue;
        }

        if !saw_structured_field {
            fallback_lines.push(line.to_string());
        }
    }

    if !saw_structured_field {
        tag_lines = fallback_lines;
    }

    let tags_text: String = tag_lines.join("\n");
    let mut seen = HashSet::new();
    let tags: Vec<String> = tags_text
        .split(&[',', '\u{ff0c}', '\n'][..])
        .map(|s| {
            s.trim()
                .trim_matches(|c| matches!(c, '"' | '\'' | '`' | '*' | '-'))
                .to_string()
        })
        .filter(|s| {
            !is_placeholder_ai_token(s)
                && strip_prefixed_value(s, "LANG").is_none()
                && strip_prefixed_value(s, "TITLE").is_none()
                && strip_prefixed_value(s, "QUERIES").is_none()
                && strip_prefixed_value(s, "TAGS").is_none()
        })
        .filter(|s| seen.insert(s.to_lowercase()))
        .take(MAX_AI_TAGS)
        .collect();

    (tags, code_language, ai_title, ai_queries)
}

#[derive(Debug, Deserialize)]
struct SystemPrompts {
    #[serde(rename = "zh-CN")]
    zh_cn: PromptConfig,
    #[serde(rename = "en-US")]
    en_us: PromptConfig,
}

#[derive(Debug, Deserialize)]
struct PromptConfig {
    system_prompt: String,
}

// Lazy load system prompts
static SYSTEM_PROMPTS: LazyLock<SystemPrompts> = LazyLock::new(|| {
    serde_json::from_str(SYSTEM_PROMPTS_JSON).expect("Failed to parse system prompts JSON")
});

static TIMELINE_PROMPTS: LazyLock<SystemPrompts> = LazyLock::new(|| {
    serde_json::from_str(TIMELINE_PROMPTS_JSON).expect("Failed to parse timeline prompts JSON")
});

/// Get system prompt (by language)
pub fn get_system_prompt(language: &str) -> &'static str {
    match language {
        "zh-CN" | "zh" => &SYSTEM_PROMPTS.zh_cn.system_prompt,
        "en-US" | "en" => &SYSTEM_PROMPTS.en_us.system_prompt,
        _ => &SYSTEM_PROMPTS.zh_cn.system_prompt, // Default to Chinese
    }
}

/// Get timeline summary prompt (by language)
pub fn get_timeline_prompt(language: &str) -> &'static str {
    match language {
        "zh-CN" | "zh" => &TIMELINE_PROMPTS.zh_cn.system_prompt,
        "en-US" | "en" => &TIMELINE_PROMPTS.en_us.system_prompt,
        _ => &TIMELINE_PROMPTS.zh_cn.system_prompt, // Default to Chinese
    }
}

fn strip_prefixed_value<'a>(value: &'a str, key: &str) -> Option<&'a str> {
    let key = key.trim_end_matches(':');
    // Strip common markdown list/heading prefixes (`- `, `* `, `• `, `**`)
    let mut s = value.trim();
    loop {
        if let Some(rest) = s
            .strip_prefix("- ")
            .or_else(|| s.strip_prefix("* "))
            .or_else(|| s.strip_prefix("• "))
        {
            s = rest.trim_start();
            continue;
        }
        if let Some(rest) = s.strip_prefix("**") {
            s = rest.trim_start();
            continue;
        }
        break;
    }

    let s_bytes = s.as_bytes();
    let key_bytes = key.as_bytes();
    if s_bytes.len() < key_bytes.len()
        || !s_bytes[..key_bytes.len()].eq_ignore_ascii_case(key_bytes)
    {
        return None;
    }

    let mut rest = &s[key_bytes.len()..];
    // Allow optional closing bold markers before the colon (e.g. `**TITLE**: foo` or `**TITLE:** foo`)
    rest = rest.trim_start();
    if let Some(after_bold) = rest.strip_prefix("**") {
        rest = after_bold.trim_start();
    }
    let rest = rest
        .strip_prefix(':')
        .or_else(|| rest.strip_prefix('：'))?;
    let mut cleaned = rest.trim();
    if let Some(after_bold) = cleaned.strip_prefix("**") {
        cleaned = after_bold.trim();
    }
    if let Some(before_bold) = cleaned.strip_suffix("**") {
        cleaned = before_bold.trim();
    }
    Some(cleaned)
}

fn normalize_optional_text(value: Option<&str>) -> Option<String> {
    let normalized = value.unwrap_or("").trim().trim_matches(|c| matches!(c, '"' | '\'' | '`'));
    if is_placeholder_ai_token(normalized) {
        None
    } else {
        Some(normalized.to_string())
    }
}

#[derive(Debug, Error)]
pub enum AIError {
    #[error("HTTP request failed: {0}")]
    RequestError(#[from] reqwest::Error),
    #[error("API error: {0}")]
    ApiError(String),
    #[error("Invalid configuration: {0}")]
    ConfigError(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum AIProvider {
    SiliconFlow,
    Volcano,
    Alibaba,
    OpenAI,
    Gemini,
    Custom { name: String, base_url: String },
}

impl AIProvider {
    pub fn base_url(&self) -> &str {
        match self {
            AIProvider::SiliconFlow => "https://api.siliconflow.cn/v1",
            AIProvider::Volcano => "https://ark.cn-beijing.volces.com/api/v3",
            AIProvider::Alibaba => "https://dashscope.aliyuncs.com/compatible-mode/v1",
            AIProvider::OpenAI => "https://api.openai.com/v1",
            AIProvider::Gemini => "https://generativelanguage.googleapis.com/v1beta/openai",
            AIProvider::Custom { base_url, .. } => base_url,
        }
    }

    pub fn name(&self) -> &str {
        match self {
            AIProvider::SiliconFlow => "SiliconFlow",
            AIProvider::Volcano => "Volcano",
            AIProvider::Alibaba => "Alibaba",
            AIProvider::OpenAI => "OpenAI",
            AIProvider::Gemini => "Gemini",
            AIProvider::Custom { name, .. } => name,
        }
    }

    /// Get available models for this provider (fallback list)
    pub fn available_models(&self) -> Vec<String> {
        match self {
            AIProvider::SiliconFlow => vec![
                "Qwen/Qwen2.5-7B-Instruct".to_string(),
                "Qwen/Qwen2.5-14B-Instruct".to_string(),
                "Qwen/Qwen2.5-32B-Instruct".to_string(),
                "Qwen/Qwen2.5-72B-Instruct".to_string(),
                "deepseek-ai/DeepSeek-V2.5".to_string(),
                "THUDM/glm-4-9b-chat".to_string(),
            ],
            AIProvider::Volcano => vec![
                "doubao-seed-1-8-251228".to_string(),
                "ep-20250101-xxxxx".to_string(),
            ],
            AIProvider::Alibaba => vec![
                "qwen-turbo".to_string(),
                "qwen-plus".to_string(),
                "qwen-max".to_string(),
                "qwen-max-longcontext".to_string(),
            ],
            AIProvider::OpenAI => vec![
                "gpt-4o".to_string(),
                "gpt-4o-mini".to_string(),
                "gpt-4-turbo".to_string(),
                "gpt-3.5-turbo".to_string(),
            ],
            AIProvider::Gemini => vec![
                "gemini-2.0-flash".to_string(),
                "gemini-1.5-flash".to_string(),
                "gemini-1.5-pro".to_string(),
            ],
            AIProvider::Custom { .. } => vec![
                "gpt-3.5-turbo".to_string(),
                "gpt-4".to_string(),
                "gpt-4-turbo".to_string(),
            ],
        }
    }

    /// Get default model
    pub fn default_model(&self) -> String {
        match self {
            AIProvider::SiliconFlow => "Qwen/Qwen2.5-7B-Instruct".to_string(),
            AIProvider::Volcano => "doubao-seed-1-8-251228".to_string(),
            AIProvider::Alibaba => "qwen-turbo".to_string(),
            AIProvider::OpenAI => "gpt-4o-mini".to_string(),
            AIProvider::Gemini => "gemini-2.0-flash".to_string(),
            AIProvider::Custom { .. } => "gpt-3.5-turbo".to_string(),
        }
    }
}

/// AI 供应商的凭证信息
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AICredentials {
    pub api_key: String,
    pub model: String,
}

impl AICredentials {
    pub fn new(api_key: String, model: String) -> Self {
        Self { api_key, model }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AIConfig {
    pub current_provider: AIProvider,
    pub credentials: HashMap<String, AICredentials>, // key 是 provider 的字符串表示
    pub enabled: bool,
    #[serde(default)]
    pub custom_prompt: Option<String>, // 用户自定义提示词（未来功能）
    #[serde(default)]
    pub auto_translate_enabled: bool,
    #[serde(default = "default_auto_translate_source_lang")]
    pub auto_translate_source_lang: String,
    #[serde(default = "default_auto_translate_target_lang")]
    pub auto_translate_target_lang: String,
}

fn default_auto_translate_source_lang() -> String {
    "en".to_string()
}

fn default_auto_translate_target_lang() -> String {
    "zh-CN".to_string()
}

impl AIConfig {
    /// 获取当前供应商的凭证
    pub fn get_current_credentials(&self) -> Option<&AICredentials> {
        self.credentials
            .get(&self.provider_key(&self.current_provider))
    }

    /// 获取当前供应商的 API Key
    pub fn get_current_api_key(&self) -> String {
        self.get_current_credentials()
            .map(|c| c.api_key.clone())
            .unwrap_or_default()
    }

    /// 获取当前供应商的模型
    pub fn get_current_model(&self) -> String {
        self.get_current_credentials()
            .map(|c| c.model.clone())
            .unwrap_or_else(|| self.current_provider.default_model())
    }

    /// 设置当前供应商的凭证
    pub fn set_current_credentials(&mut self, api_key: String, model: String) {
        let key = self.provider_key(&self.current_provider);
        self.credentials
            .insert(key, AICredentials::new(api_key, model));
    }

    /// 生成供应商的唯一键
    fn provider_key(&self, provider: &AIProvider) -> String {
        match provider {
            AIProvider::SiliconFlow => "siliconflow".to_string(),
            AIProvider::Volcano => "volcano".to_string(),
            AIProvider::Alibaba => "alibaba".to_string(),
            AIProvider::OpenAI => "openai".to_string(),
            AIProvider::Gemini => "gemini".to_string(),
            AIProvider::Custom { name, .. } => format!("custom_{}", name),
        }
    }
}

impl Default for AIConfig {
    fn default() -> Self {
        Self {
            current_provider: AIProvider::SiliconFlow,
            credentials: HashMap::new(),
            enabled: false,
            custom_prompt: None,
            auto_translate_enabled: false,
            auto_translate_source_lang: default_auto_translate_source_lang(),
            auto_translate_target_lang: default_auto_translate_target_lang(),
        }
    }
}

// 用于反序列化旧格式配置的临时结构
#[derive(Debug, Deserialize)]
struct LegacyAIConfig {
    provider: AIProvider,
    api_key: String,
    model: String,
    enabled: bool,
}

impl AIConfig {
    /// 从旧格式配置迁移
    pub fn from_legacy(json_str: &str) -> Result<Self, serde_json::Error> {
        // 尝试解析为新格式
        if let Ok(config) = serde_json::from_str::<AIConfig>(json_str) {
            return Ok(config);
        }

        // 如果失败，尝试解析为旧格式并迁移
        let legacy: LegacyAIConfig = serde_json::from_str(json_str)?;

        let mut config = AIConfig {
            current_provider: legacy.provider.clone(),
            credentials: HashMap::new(),
            enabled: legacy.enabled,
            custom_prompt: None,
            ..Default::default()
        };

        // 将旧的 api_key 和 model 迁移到 credentials
        if !legacy.api_key.is_empty() {
            config.set_current_credentials(legacy.api_key, legacy.model);
        }

        Ok(config)
    }
}

#[derive(Debug, Serialize)]
struct ChatMessage {
    role: String,
    content: String,
}

#[derive(Debug, Serialize)]
struct ChatRequest {
    model: String,
    messages: Vec<ChatMessage>,
    max_tokens: u32,
    temperature: f32,
}

#[derive(Debug, Deserialize)]
struct ChatResponse {
    choices: Vec<Choice>,
}

#[derive(Debug, Deserialize)]
struct Choice {
    message: Message,
}

#[derive(Debug, Deserialize)]
struct Message {
    #[serde(default)]
    content: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ErrorResponse {
    code: Option<i32>,
    #[serde(default)]
    message: String,
    #[serde(default)]
    data: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct NestedErrorEnvelope {
    error: NestedErrorDetail,
}

#[derive(Debug, Deserialize)]
struct NestedErrorDetail {
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    code: Option<serde_json::Value>,
    #[serde(rename = "type", default)]
    error_type: Option<String>,
}

fn extract_api_error_from_body(body: &str, is_http_error: bool) -> Option<String> {
    if let Ok(nested) = serde_json::from_str::<NestedErrorEnvelope>(body) {
        let msg = nested.error.message.unwrap_or_default();
        let code_part = nested
            .error
            .code
            .map(|v| format!(" (code {})", v))
            .or_else(|| nested.error.error_type.map(|t| format!(" ({})", t)))
            .unwrap_or_default();
        if !msg.trim().is_empty() || !code_part.is_empty() {
            return Some(format!("API error{}: {}", code_part, msg.trim()));
        }
    }
    if let Ok(error_response) = serde_json::from_str::<ErrorResponse>(body) {
        if let Some(code) = error_response.code {
            // Ignore nominal success codes (0 or 200) on HTTP 200 responses.
            if is_http_error || !matches!(code, 0 | 200) {
                let detail = error_response
                    .data
                    .map(|value| format!(" | data: {}", value))
                    .unwrap_or_default();
                return Some(format!(
                    "API error code {}: {}{}",
                    code, error_response.message, detail
                ));
            }
        } else if is_http_error && !error_response.message.trim().is_empty() {
            return Some(error_response.message);
        }
    }
    None
}

fn parse_chat_response(body: &str) -> Result<ChatResponse, AIError> {
    if let Some(err_msg) = extract_api_error_from_body(body, false) {
        return Err(AIError::ApiError(err_msg));
    }
    serde_json::from_str::<ChatResponse>(body).map_err(|parse_err| {
        if let Some(err_msg) = extract_api_error_from_body(body, true) {
            AIError::ApiError(err_msg)
        } else {
            AIError::ApiError(format!("Failed to parse response: {}", parse_err))
        }
    })
}

#[derive(Debug, Deserialize)]
struct ModelsResponse {
    data: Vec<ModelEntry>,
}

#[derive(Debug, Deserialize)]
struct ModelEntry {
    id: String,
}

/// Fetch available models from a provider's /models endpoint (OpenAI-compatible).
pub async fn fetch_models(base_url: &str, api_key: &str) -> Result<Vec<String>, AIError> {
    let validated_base = validate_ai_base_url(base_url)?;
    let url = format!("{}/models", validated_base);
    let client = crate::http_client::build_pinned_client_for_url(
        &url,
        Duration::from_secs(30),
        Duration::from_secs(10),
        true,
    )
    .await
    .map_err(AIError::ConfigError)?;

    println!("[AI] Fetching models from: {}", url);

    let response = client
        .get(&url)
        .header("Authorization", format!("Bearer {}", api_key))
        .send()
        .await?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = crate::http_client::read_response_text_bounded(response, 64 * 1024).await?;
        eprintln!("[AI] Fetch models failed with status {}", status);
        return Err(AIError::ApiError(error_text));
    }

    let body =
        crate::http_client::read_response_text_bounded(response, MAX_AI_RESPONSE_BYTES).await?;
    let models_resp: ModelsResponse = serde_json::from_str(&body)
        .map_err(|e| AIError::ApiError(format!("Failed to parse models response: {}", e)))?;

    let mut model_ids: Vec<String> = models_resp.data.into_iter().map(|m| m.id).collect();
    model_ids.sort();

    println!("[AI] Fetched {} models", model_ids.len());
    Ok(model_ids)
}

pub struct AIService {
    config: AIConfig,
}

impl AIService {
    pub fn new(config: AIConfig) -> Self {
        Self { config }
    }

    pub async fn generate_tags(
        &self,
        content: &str,
        language: &str,
    ) -> Result<(Vec<String>, Option<String>, Option<String>, Vec<String>), AIError> {
        if !self.config.enabled {
            return Ok((Vec::new(), None, None, Vec::new()));
        }

        let api_key = self.config.get_current_api_key();

        // Only try if API key exists.
        if api_key.is_empty() {
            return Ok((Vec::new(), None, None, Vec::new()));
        }

        // Sanitize and truncate content (考虑 UTF-8 字符边界)
        let max_len = 1000; // 增加到1000字符，因为不用担心token限制
        let truncated = if content.len() <= max_len {
            content
        } else {
            // 找到最后一个有效的字符边界
            let mut end = max_len;
            while end > 0 && !content.is_char_boundary(end) {
                end -= 1;
            }
            &content[..end]
        };
        let sanitized = truncated.replace('\0', "").trim().to_string();

        if sanitized.is_empty() {
            return Ok((Vec::new(), None, None, Vec::new()));
        }

        // 获取提示词：优先使用用户自定义，否则使用系统提示词
        let system_prompt = if let Some(custom) = &self.config.custom_prompt {
            custom.as_str()
        } else {
            get_system_prompt(language)
        };

        let content_label = match language {
            "en-US" | "en" => "Content",
            _ => "内容",
        };
        let prompt = format!("{}\n\n{}：{}", system_prompt, content_label, sanitized);

        let model = self.config.get_current_model();
        let request = ChatRequest {
            model: model.clone(),
            messages: vec![ChatMessage {
                role: "user".to_string(),
                content: prompt.clone(),
            }],
            max_tokens: MAX_AI_TAG_RESPONSE_TOKENS,
            temperature: 0.7,
        };

        let validated_base = validate_ai_base_url(self.config.current_provider.base_url())?;
        let url = format!("{}/chat/completions", validated_base);
        let client = crate::http_client::build_pinned_client_for_url(
            &url,
            Duration::from_secs(45),
            Duration::from_secs(15),
            true,
        )
        .await
        .map_err(AIError::ConfigError)?;

        println!(
            "[AI] request: model={}, language={}, prompt_len={}",
            model,
            language,
            prompt.len()
        );

        let mut attempt = 1;
        let response = loop {
            let send_result = client
                .post(&url)
                .timeout(Duration::from_secs(45))
                .header("Authorization", format!("Bearer {}", api_key))
                .header("Content-Type", "application/json")
                .json(&request)
                .send()
                .await;

            match send_result {
                Ok(response) => {
                    let status = response.status();
                    if (status == reqwest::StatusCode::TOO_MANY_REQUESTS || status.is_server_error())
                        && attempt < AI_REQUEST_MAX_ATTEMPTS
                    {
                        let backoff_ms = 400_u64 * attempt as u64;
                        eprintln!(
                            "[AI] transient HTTP {} (attempt {}/{}), retry in {}ms",
                            status, attempt, AI_REQUEST_MAX_ATTEMPTS, backoff_ms
                        );
                        tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
                        attempt += 1;
                        continue;
                    }
                    break response;
                }
                Err(err) => {
                    let retryable = err.is_timeout() || err.is_connect() || err.is_body();
                    if !retryable || attempt >= AI_REQUEST_MAX_ATTEMPTS {
                        return Err(AIError::RequestError(err));
                    }

                    let backoff_ms = 300_u64 * attempt as u64;
                    eprintln!(
                        "[AI] request send failed (attempt {}/{}), retry in {}ms: {}",
                        attempt, AI_REQUEST_MAX_ATTEMPTS, backoff_ms, err
                    );
                    tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
                    attempt += 1;
                }
            }
        };

        let status = response.status();
        println!("[AI] response status: {}", status);

        if !status.is_success() {
            let error_text =
                crate::http_client::read_response_text_bounded(response, 64 * 1024).await?;
            eprintln!("[AI] request failed with status {}", status);
            let formatted =
                extract_api_error_from_body(&error_text, true).unwrap_or(error_text);
            return Err(AIError::ApiError(formatted));
        }

        let response_text =
            crate::http_client::read_response_text_bounded(response, MAX_AI_RESPONSE_BYTES)
                .await?;
        println!("[AI] response size: {} bytes", response_text.len());

        let chat_response = parse_chat_response(&response_text)?;

        if let Some(choice) = chat_response.choices.first() {
            let raw_text = choice.message.content.as_deref().unwrap_or("").trim();
            println!("[AI] generated response length: {}", raw_text.len());

            let (tags, code_language, ai_title, ai_queries) = parse_ai_tag_output(raw_text);

            println!(
                "[AI] parsed tags count={}, code_language={:?}, has_title={}, queries_count={}",
                tags.len(),
                code_language,
                ai_title.is_some(),
                ai_queries.len()
            );
            Ok((tags, code_language, ai_title, ai_queries))
        } else {
            Ok((Vec::new(), None, None, Vec::new()))
        }
    }

    /// Perform a live connectivity probe regardless of `config.enabled` so Settings can
    /// verify credentials before the user flips the enable toggle.
    pub async fn test_connection(&self) -> Result<(), AIError> {
        let api_key = self.config.get_current_api_key();
        if api_key.trim().is_empty() {
            return Err(AIError::ConfigError("API key is empty".to_string()));
        }
        let validated_base = validate_ai_base_url(self.config.current_provider.base_url())?;
        let url = format!("{}/chat/completions", validated_base);
        let client = crate::http_client::build_pinned_client_for_url(
            &url,
            Duration::from_secs(30),
            Duration::from_secs(10),
            true,
        )
        .await
        .map_err(AIError::ConfigError)?;
        let request = ChatRequest {
            model: self.config.get_current_model(),
            messages: vec![ChatMessage {
                role: "user".to_string(),
                content: "Reply OK".to_string(),
            }],
            max_tokens: 8,
            temperature: 0.0,
        };
        let response = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&request)
            .send()
            .await?;

        let status = response.status();
        let body =
            crate::http_client::read_response_text_bounded(response, 256 * 1024).await?;
        if !status.is_success() {
            let formatted = extract_api_error_from_body(&body, true).unwrap_or(body);
            return Err(AIError::ApiError(format!("HTTP {}: {}", status, formatted)));
        }
        let chat_response = parse_chat_response(&body)?;
        if chat_response.choices.is_empty() {
            return Err(AIError::ApiError("Empty choices from model".to_string()));
        }
        Ok(())
    }

    pub async fn generate_structured_text(
        &self,
        system_prompt: &str,
        user_prompt: &str,
        max_tokens: u32,
        temperature: f32,
    ) -> Result<String, AIError> {
        if !self.config.enabled {
            return Err(AIError::ConfigError("AI feature is disabled".to_string()));
        }

        let api_key = self.config.get_current_api_key();
        if api_key.is_empty() {
            return Err(AIError::ConfigError("API key is empty".to_string()));
        }

        let model = self.config.get_current_model();
        let request = ChatRequest {
            model,
            messages: vec![
                ChatMessage {
                    role: "system".to_string(),
                    content: system_prompt.to_string(),
                },
                ChatMessage {
                    role: "user".to_string(),
                    content: user_prompt.to_string(),
                },
            ],
            max_tokens: max_tokens.clamp(128, 2200),
            temperature: temperature.clamp(0.0, 1.2),
        };

        let validated_base = validate_ai_base_url(self.config.current_provider.base_url())?;
        let url = format!("{}/chat/completions", validated_base);
        let client = crate::http_client::build_pinned_client_for_url(
            &url,
            Duration::from_secs(120),
            Duration::from_secs(15),
            true,
        )
        .await
        .map_err(AIError::ConfigError)?;

        let response = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&request)
            .send()
            .await?;

        if !response.status().is_success() {
            let error_text =
                crate::http_client::read_response_text_bounded(response, 64 * 1024).await?;
            let formatted =
                extract_api_error_from_body(&error_text, true).unwrap_or(error_text);
            return Err(AIError::ApiError(formatted));
        }

        let response_text =
            crate::http_client::read_response_text_bounded(response, MAX_AI_RESPONSE_BYTES)
                .await?;
        let chat_response = parse_chat_response(&response_text)?;

        let output = chat_response
            .choices
            .first()
            .and_then(|choice| choice.message.content.as_deref())
            .map(|c| c.trim().to_string())
            .unwrap_or_default();

        if output.is_empty() {
            return Err(AIError::ApiError("Empty response from model".to_string()));
        }

        Ok(output)
    }

    pub async fn generate_timeline_summary(
        &self,
        items: &[crate::core::models::ClipboardItem],
        language: &str,
    ) -> Result<String, AIError> {
        if !self.config.enabled {
            return Err(AIError::ConfigError("AI feature is disabled".to_string()));
        }

        println!(
            "[Timeline AI] Starting summary generation for {} items",
            items.len()
        );

        let api_key = self.config.get_current_api_key();

        if api_key.is_empty() {
            println!("[Timeline AI] Error: API key is empty");
            return Err(AIError::ConfigError("API key is empty".to_string()));
        }

        // Build timeline data summary (bounded & credential-filtered)
        let mut timeline_data = String::new();
        for item in items.iter().take(MAX_TIMELINE_SUMMARY_ITEMS) {
            let timestamp = item.updated_at;
            let hour = Local
                .timestamp_opt(timestamp, 0)
                .single()
                .map(|dt| dt.hour())
                .unwrap_or(0);

            let content = if item.type_ == "image" {
                item.ocr_text.as_deref().unwrap_or("").trim()
            } else {
                item.content.as_deref().unwrap_or("").trim()
            };
            if content.is_empty()
                || crate::core::content_policy::is_sensitive_credential_candidate(content)
            {
                continue;
            }

            // Safely truncate content at char boundary
            let content_preview = if content.chars().count() > 100 {
                let truncated: String = content.chars().take(100).collect();
                format!("{}...", truncated)
            } else {
                content.to_string()
            };

            timeline_data.push_str(&format!("{}:00 - {}\n", hour, content_preview));
        }

        if timeline_data.is_empty() {
            println!("[Timeline AI] No data to summarize");
            return Ok(match language {
                "en-US" | "en" => "No clipboard activity for this period.".to_string(),
                _ => "这段时间没有剪贴板活动。".to_string(),
            });
        }

        // Get timeline prompt
        let system_prompt = get_timeline_prompt(language);
        let prompt = format!("{}\n\n{}", system_prompt, timeline_data);

        println!("[Timeline AI] Prompt length: {} chars", prompt.len());

        let model = self.config.get_current_model();
        let request = ChatRequest {
            model: model.clone(),
            messages: vec![ChatMessage {
                role: "user".to_string(),
                content: prompt,
            }],
            max_tokens: 500,
            temperature: 0.7,
        };

        let validated_base = validate_ai_base_url(self.config.current_provider.base_url())?;
        let url = format!("{}/chat/completions", validated_base);
        let client = crate::http_client::build_pinned_client_for_url(
            &url,
            Duration::from_secs(120),
            Duration::from_secs(15),
            true,
        )
        .await
        .map_err(AIError::ConfigError)?;

        println!("[Timeline AI] Sending request to: {}", url);

        let response = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&request)
            .send()
            .await?;

        let status = response.status();
        println!("[Timeline AI] Response status: {}", status);

        if !status.is_success() {
            let error_text =
                crate::http_client::read_response_text_bounded(response, 64 * 1024).await?;
            eprintln!("[Timeline AI] request failed with status {}", status);
            let formatted =
                extract_api_error_from_body(&error_text, true).unwrap_or(error_text);
            return Err(AIError::ApiError(formatted));
        }

        let response_text =
            crate::http_client::read_response_text_bounded(response, MAX_AI_RESPONSE_BYTES)
                .await?;
        println!(
            "[Timeline AI] Response received, length: {} chars",
            response_text.len()
        );

        let chat_response = parse_chat_response(&response_text)?;

        if let Some(choice) = chat_response.choices.first() {
            let summary = choice
                .message
                .content
                .as_deref()
                .unwrap_or("")
                .trim()
                .to_string();
            if summary.is_empty() {
                return Err(AIError::ApiError("AI returned an empty timeline summary".to_string()));
            }
            println!("[Timeline AI] summary done");
            Ok(summary)
        } else {
            Err(AIError::ApiError("AI returned no choices for timeline summary".to_string()))
        }
    }

    pub async fn translate_text(
        &self,
        content: &str,
        source_lang: &str,
        target_lang: &str,
    ) -> Result<String, AIError> {
        if !self.config.enabled {
            return Err(AIError::ConfigError("AI feature is disabled".to_string()));
        }
        let api_key = self.config.get_current_api_key();
        if api_key.is_empty() {
            return Err(AIError::ConfigError("API key is empty".to_string()));
        }

        let target_display = match target_lang {
            "zh-CN" | "zh" => "Simplified Chinese",
            "en-US" | "en" => "English",
            "ja" => "Japanese",
            "ko" => "Korean",
            "fr" => "French",
            "de" => "German",
            "es" => "Spanish",
            "ru" => "Russian",
            other => other,
        };

        let source_display = match source_lang {
            "auto" => "the original language",
            "en" => "English",
            "zh-CN" | "zh" => "Chinese",
            "ja" => "Japanese",
            "ko" => "Korean",
            "fr" => "French",
            "de" => "German",
            "es" => "Spanish",
            "ru" => "Russian",
            other => other,
        };

        let system_prompt = format!(
            "You are a professional, accurate translation engine. Translate the provided text from {} into {}.\nStrict rules:\n- Output ONLY the direct translation, nothing else.\n- Do not include quotes, markdown wrappers, conversational prefixes, notes, or explanations.\n- Accurately preserve numbers, technical terms, code identifiers, formatting, and line breaks.",
            source_display, target_display
        );

        let bounded_input: String = content.chars().take(MAX_TRANSLATE_INPUT_CHARS).collect();
        let char_count = bounded_input.chars().count().min(u32::MAX as usize) as u32;
        let max_tokens = char_count.saturating_mul(2).clamp(128, 2048);
        self.generate_structured_text(&system_prompt, &bounded_input, max_tokens, 0.3)
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_ai_base_url_against_ssrf_and_fragment_injection() {
        assert_eq!(
            validate_ai_base_url("https://api.openai.com/v1/").unwrap(),
            "https://api.openai.com/v1"
        );
        assert_eq!(
            validate_ai_base_url("http://127.0.0.1:11434/v1").unwrap(),
            "http://127.0.0.1:11434/v1"
        );
        assert!(validate_ai_base_url("http://example.com/v1").is_err());
        assert!(validate_ai_base_url("https://api.openai.com/v1#evil").is_err());
        assert!(validate_ai_base_url("http://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_ai_base_url("http://127.0.0.1:38470").is_err());
        assert!(validate_ai_base_url("https://0.0.0.0/v1").is_err());
        assert!(validate_ai_base_url("http://0.0.0.0:11434/v1").is_err());
        assert!(validate_ai_base_url("https://[::]/v1").is_err());
        assert!(validate_ai_base_url("https://[::ffff:0.0.0.0]/v1").is_err());
        assert!(validate_ai_base_url("https://[fd00:ec2::254]/v1").is_err());
        assert_eq!(
            validate_ai_base_url("http://[::1]:11434/v1").unwrap(),
            "http://[::1]:11434/v1"
        );
    }

    #[test]
    fn parse_ai_tag_output_preserves_first_line_when_lang_omitted() {
        let (tags, lang, title, queries) =
            parse_ai_tag_output("TITLE: Deploy Script\nTAGS: rust, ci\nQUERIES: deploy|build");
        assert_eq!(lang, None);
        assert_eq!(title.as_deref(), Some("Deploy Script"));
        assert_eq!(tags, vec!["rust", "ci"]);
        assert_eq!(queries, vec!["deploy", "build"]);

        let (tags2, lang2, title2, _) =
            parse_ai_tag_output("LANG: rust\nTITLE: Safe Helper\nTAGS: safety");
        assert_eq!(lang2.as_deref(), Some("rust"));
        assert_eq!(title2.as_deref(), Some("Safe Helper"));
        assert_eq!(tags2, vec!["safety"]);
    }

    #[test]
    fn parse_ai_tag_output_strips_fences_handles_midbody_lang_and_filters_none_tags() {
        let fenced = "```text\nTITLE: Release Notes\nLANG: markdown\nTAGS: none, N/A, release\nQUERIES: changelog|none\n```";
        let (tags, lang, title, queries) = parse_ai_tag_output(fenced);
        assert_eq!(lang.as_deref(), Some("markdown"));
        assert_eq!(title.as_deref(), Some("Release Notes"));
        assert_eq!(tags, vec!["release"]);
        assert_eq!(queries, vec!["changelog"]);

        let (empty_tags, _, _, _) = parse_ai_tag_output("TAGS: none\n");
        assert!(empty_tags.is_empty());
    }
}
