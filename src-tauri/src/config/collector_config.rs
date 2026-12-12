use serde::{Deserialize, Serialize};

fn truncate_utf8_bytes(value: &mut String, max_bytes: usize) {
    if value.len() <= max_bytes {
        return;
    }
    let mut end = max_bytes;
    while end > 0 && !value.is_char_boundary(end) {
        end -= 1;
    }
    value.truncate(end);
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollectorConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub endpoint: String,
    #[serde(default)]
    pub token: String,
    /// Unix timestamp of the most recent collector sync attempt.
    #[serde(default, alias = "last_successful_sync_at")]
    pub last_sync_at: Option<i64>,
}

impl Default for CollectorConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            endpoint: String::new(),
            token: String::new(),
            last_sync_at: None,
        }
    }
}

impl CollectorConfig {
    pub fn validate(&mut self) {
        self.endpoint = self.endpoint.trim().trim_end_matches('/').to_string();
        self.token = self.token.trim().to_string();
        truncate_utf8_bytes(&mut self.endpoint, 2048);
        truncate_utf8_bytes(&mut self.token, 4096);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_truncates_multibyte_utf8_without_panicking() {
        let mut cfg = CollectorConfig {
            enabled: true,
            endpoint: format!("https://example.com/{}", "中文路径".repeat(400)),
            token: "密钥".repeat(1200),
            last_sync_at: None,
        };
        cfg.validate();
        assert!(cfg.endpoint.len() <= 2048);
        assert!(cfg.token.len() <= 4096);
        assert!(cfg.endpoint.is_char_boundary(cfg.endpoint.len()));
        assert!(cfg.token.is_char_boundary(cfg.token.len()));
    }
}
