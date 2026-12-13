use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmailRelayConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub smtp_host: String,
    #[serde(default = "default_smtp_port")]
    pub smtp_port: u16,
    #[serde(default = "default_encryption")]
    pub encryption: String, // "none" | "starttls" | "tls"
    #[serde(default)]
    pub allow_insecure_certs: bool,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub from_address: String,
    #[serde(default = "default_from_name")]
    pub from_name: String,
    #[serde(default)]
    pub default_recipients: Vec<String>,
    #[serde(default = "default_true")]
    pub send_to_self_by_default: bool,
    #[serde(default = "default_subject_prefix")]
    pub subject_prefix: String,
}

fn default_smtp_port() -> u16 {
    465
}

fn default_encryption() -> String {
    "tls".to_string()
}

fn default_from_name() -> String {
    "Qollect".to_string()
}

fn default_true() -> bool {
    true
}

fn default_subject_prefix() -> String {
    "[Qollect] ".to_string()
}

impl Default for EmailRelayConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            smtp_host: String::new(),
            smtp_port: 465,
            encryption: "tls".to_string(),
            allow_insecure_certs: false,
            username: String::new(),
            password: String::new(),
            from_address: String::new(),
            from_name: "Qollect".to_string(),
            default_recipients: Vec::new(),
            send_to_self_by_default: true,
            subject_prefix: "[Qollect] ".to_string(),
        }
    }
}

impl EmailRelayConfig {
    pub fn validate(&self) -> Result<(), String> {
        if !self.enabled {
            return Ok(());
        }
        self.validate_connection_fields()
    }

    pub fn validate_connection_fields(&self) -> Result<(), String> {
        if self.smtp_host.trim().is_empty() {
            return Err("SMTP 服务器地址不能为空".into());
        }
        if self.from_address.trim().is_empty() {
            return Err("发件人企业邮箱不能为空".into());
        }
        let enc = self.encryption.trim().to_ascii_lowercase();
        if !matches!(enc.as_str(), "tls" | "starttls" | "none" | "") {
            return Err(format!(
                "不支持的 SMTP 加密模式 '{}'（仅允许 tls / starttls / none）",
                self.encryption
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_to_strict_tls_certificate_verification() {
        assert!(!EmailRelayConfig::default().allow_insecure_certs);
        let parsed: EmailRelayConfig = serde_json::from_str("{}").expect("deserialize default");
        assert!(!parsed.allow_insecure_certs);
    }
}
