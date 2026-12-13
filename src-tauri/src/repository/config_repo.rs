use crate::ai::AIConfig;
use crate::config::secure_store::{seal_json, unseal_json};
use crate::config::GeneralConfig;
use crate::config::CollectorConfig;
use crate::mcp::McpConfig;
use crate::ocr::OcrConfig;
use crate::share::ShareConfig;
use crate::email::EmailRelayConfig;
use serde::Serialize;
use sqlx::SqlitePool;

/// 配置仓库，负责持久化应用配置
pub struct ConfigRepository {
    pool: SqlitePool,
    general_config_lock: tokio::sync::Mutex<()>,
    collector_config_lock: tokio::sync::Mutex<()>,
}

fn decode_storage_error(message: String) -> sqlx::Error {
    sqlx::Error::Decode(Box::new(std::io::Error::new(
        std::io::ErrorKind::InvalidData,
        message,
    )))
}

fn encode_storage_error(message: String) -> sqlx::Error {
    sqlx::Error::Encode(Box::new(std::io::Error::new(
        std::io::ErrorKind::InvalidData,
        message,
    )))
}

fn decode_config_value_with_status(
    value: &str,
    sensitive: bool,
) -> Result<(String, bool), sqlx::Error> {
    if !sensitive {
        return Ok((value.to_string(), false));
    }
    match unseal_json(value).map_err(decode_storage_error)? {
        Some(plain) => Ok((plain, false)),
        None => Ok((value.to_string(), true)),
    }
}

fn decode_config_value(value: &str, sensitive: bool) -> Result<String, sqlx::Error> {
    decode_config_value_with_status(value, sensitive).map(|(plain, _)| plain)
}

fn encode_config_value<T: Serialize>(config: &T, sensitive: bool) -> Result<String, sqlx::Error> {
    let plain = serde_json::to_string(config).map_err(|e| sqlx::Error::Encode(Box::new(e)))?;
    if !sensitive {
        return Ok(plain);
    }
    seal_json(&plain).map_err(encode_storage_error)
}

impl ConfigRepository {
    pub fn new(pool: SqlitePool) -> Self {
        Self {
            pool,
            general_config_lock: tokio::sync::Mutex::new(()),
            collector_config_lock: tokio::sync::Mutex::new(()),
        }
    }

    /// Serialize read-modify-write mutations on `general_config` so concurrent settings saves
    /// and lock password updates/rehashes never clobber each other.
    pub async fn lock_general_config(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.general_config_lock.lock().await
    }

    /// 初始化配置表
    pub async fn init_table(&self) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS app_config (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )
            "#,
        )
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// 保存 AI 配置
    pub async fn save_ai_config(&self, config: &AIConfig) -> Result<(), sqlx::Error> {
        let value = encode_config_value(config, true)?;
        let now = chrono::Utc::now().timestamp();

        sqlx::query(
            r#"
            INSERT INTO app_config (key, value, updated_at)
            VALUES ('ai_config', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = ?
            "#,
        )
        .bind(&value)
        .bind(now)
        .bind(&value)
        .bind(now)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// 加载 AI 配置
    pub async fn load_ai_config(&self) -> Result<Option<AIConfig>, sqlx::Error> {
        let row: Option<(String,)> =
            sqlx::query_as("SELECT value FROM app_config WHERE key = 'ai_config'")
                .fetch_optional(&self.pool)
                .await?;

        if let Some((value,)) = row {
            let (decoded_value, was_plaintext) = decode_config_value_with_status(&value, true)?;
            // Try current schema first so randomized HashMap key order never triggers
            // spurious re-encryption writes on every pure read.
            if let Ok(config) = serde_json::from_str::<AIConfig>(&decoded_value) {
                if was_plaintext {
                    let _ = self.save_ai_config(&config).await;
                }
                return Ok(Some(config));
            }
            match AIConfig::from_legacy(&decoded_value) {
                Ok(config) => {
                    println!("迁移 AI 配置到新格式");
                    let _ = self.save_ai_config(&config).await;
                    Ok(Some(config))
                }
                Err(e) => {
                    eprintln!("解析 AI 配置失败: {}", e);
                    Ok(None)
                }
            }
        } else {
            Ok(None)
        }
    }

    /// 保存 OCR 配置
    pub async fn save_ocr_config(&self, config: &OcrConfig) -> Result<(), sqlx::Error> {
        let value = encode_config_value(config, true)?;
        let now = chrono::Utc::now().timestamp();

        sqlx::query(
            r#"
            INSERT INTO app_config (key, value, updated_at)
            VALUES ('ocr_config', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = ?
            "#,
        )
        .bind(&value)
        .bind(now)
        .bind(&value)
        .bind(now)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// 加载 OCR 配置
    pub async fn load_ocr_config(&self) -> Result<Option<OcrConfig>, sqlx::Error> {
        let row: Option<(String,)> =
            sqlx::query_as("SELECT value FROM app_config WHERE key = 'ocr_config'")
                .fetch_optional(&self.pool)
                .await?;

        if let Some((value,)) = row {
            let (decoded_value, was_plaintext) = decode_config_value_with_status(&value, true)?;
            if let Ok(config) = serde_json::from_str::<OcrConfig>(&decoded_value) {
                if was_plaintext {
                    let _ = self.save_ocr_config(&config).await;
                }
                return Ok(Some(config));
            }
            match OcrConfig::from_legacy(&decoded_value) {
                Ok(config) => {
                    println!("迁移 OCR 配置到新格式");
                    let _ = self.save_ocr_config(&config).await;
                    Ok(Some(config))
                }
                Err(e) => {
                    eprintln!("解析 OCR 配置失败: {}", e);
                    Ok(None)
                }
            }
        } else {
            Ok(None)
        }
    }

    /// 保存 MCP 配置
    pub async fn save_mcp_config(&self, config: &McpConfig) -> Result<(), sqlx::Error> {
        let value = encode_config_value(config, true)?;
        let now = chrono::Utc::now().timestamp();

        sqlx::query(
            r#"
            INSERT INTO app_config (key, value, updated_at)
            VALUES ('mcp_config', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = ?
            "#,
        )
        .bind(&value)
        .bind(now)
        .bind(&value)
        .bind(now)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// 加载 MCP 配置
    pub async fn load_mcp_config(&self) -> Result<Option<McpConfig>, sqlx::Error> {
        let row: Option<(String,)> =
            sqlx::query_as("SELECT value FROM app_config WHERE key = 'mcp_config'")
                .fetch_optional(&self.pool)
                .await?;

        if let Some((value,)) = row {
            let (decoded_value, was_plaintext) = decode_config_value_with_status(&value, true)?;
            let config: McpConfig = serde_json::from_str(&decoded_value)
                .map_err(|e| sqlx::Error::Decode(Box::new(e)))?;
            if was_plaintext {
                let _ = self.save_mcp_config(&config).await;
            }
            Ok(Some(config))
        } else {
            Ok(None)
        }
    }

    /// 保存通用配置
    pub async fn save_general_config(&self, config: &GeneralConfig) -> Result<(), sqlx::Error> {
        let value = encode_config_value(config, false)?;
        let now = chrono::Utc::now().timestamp();

        sqlx::query(
            r#"
            INSERT INTO app_config (key, value, updated_at)
            VALUES ('general_config', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = ?
            "#,
        )
        .bind(&value)
        .bind(now)
        .bind(&value)
        .bind(now)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Load general config
    pub async fn load_general_config(&self) -> Result<Option<GeneralConfig>, sqlx::Error> {
        let row: Option<(String,)> =
            sqlx::query_as("SELECT value FROM app_config WHERE key = 'general_config'")
                .fetch_optional(&self.pool)
                .await?;

        if let Some((value,)) = row {
            let decoded_value = decode_config_value(&value, false)?;
            let mut config: GeneralConfig = serde_json::from_str(&decoded_value)
                .map_err(|e| sqlx::Error::Decode(Box::new(e)))?;
            config.validate();
            Ok(Some(config))
        } else {
            Ok(None)
        }
    }

    async fn save_collector_config_unlocked(
        &self,
        config: &CollectorConfig,
    ) -> Result<(), sqlx::Error> {
        let value = encode_config_value(config, true)?;
        let now = chrono::Utc::now().timestamp();

        sqlx::query(
            r#"
            INSERT INTO app_config (key, value, updated_at)
            VALUES ('collector_config', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = ?
            "#,
        )
        .bind(&value)
        .bind(now)
        .bind(&value)
        .bind(now)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    pub async fn save_collector_config(&self, config: &CollectorConfig) -> Result<(), sqlx::Error> {
        let _guard = self.collector_config_lock.lock().await;
        self.save_collector_config_unlocked(config).await
    }

    /// Atomically update only `last_sync_at` without overwriting concurrent edits to
    /// `enabled`, `endpoint`, or `token`.
    pub async fn update_collector_last_sync_at(&self, timestamp: i64) -> Result<(), sqlx::Error> {
        let _guard = self.collector_config_lock.lock().await;
        if let Some(mut cfg) = self.load_collector_config_unlocked().await? {
            cfg.last_sync_at = Some(timestamp);
            self.save_collector_config_unlocked(&cfg).await?;
        }
        Ok(())
    }

    async fn load_collector_config_unlocked(&self) -> Result<Option<CollectorConfig>, sqlx::Error> {
        let row: Option<(String,)> =
            sqlx::query_as("SELECT value FROM app_config WHERE key = 'collector_config'")
                .fetch_optional(&self.pool)
                .await?;

        if let Some((value,)) = row {
            let (decoded_value, was_plaintext) = decode_config_value_with_status(&value, true)?;
            let mut config: CollectorConfig = serde_json::from_str(&decoded_value)
                .map_err(|e| sqlx::Error::Decode(Box::new(e)))?;
            config.validate();
            if was_plaintext {
                let _ = self.save_collector_config_unlocked(&config).await;
            }
            Ok(Some(config))
        } else {
            Ok(None)
        }
    }

    pub async fn load_collector_config(&self) -> Result<Option<CollectorConfig>, sqlx::Error> {
        let _guard = self.collector_config_lock.lock().await;
        self.load_collector_config_unlocked().await
    }

    /// Save share config
    pub async fn save_share_config(&self, config: &ShareConfig) -> Result<(), sqlx::Error> {
        let value = encode_config_value(config, true)?;
        let now = chrono::Utc::now().timestamp();

        sqlx::query(
            r#"
            INSERT INTO app_config (key, value, updated_at)
            VALUES ('share_config', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = ?
            "#,
        )
        .bind(&value)
        .bind(now)
        .bind(&value)
        .bind(now)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Load share config
    pub async fn load_share_config(&self) -> Result<Option<ShareConfig>, sqlx::Error> {
        let row: Option<(String,)> =
            sqlx::query_as("SELECT value FROM app_config WHERE key = 'share_config'")
                .fetch_optional(&self.pool)
                .await?;

        if let Some((value,)) = row {
            let (decoded_value, was_plaintext) = decode_config_value_with_status(&value, true)?;
            let config: ShareConfig = serde_json::from_str(&decoded_value)
                .map_err(|e| sqlx::Error::Decode(Box::new(e)))?;
            if was_plaintext {
                let _ = self.save_share_config(&config).await;
            }
            Ok(Some(config))
        } else {
            Ok(None)
        }
    }

    /// Save email relay config
    pub async fn save_email_relay_config(&self, config: &EmailRelayConfig) -> Result<(), sqlx::Error> {
        let value = encode_config_value(config, true)?;
        let now = chrono::Utc::now().timestamp();

        sqlx::query(
            r#"
            INSERT INTO app_config (key, value, updated_at)
            VALUES ('email_relay_config', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = ?
            "#,
        )
        .bind(&value)
        .bind(now)
        .bind(&value)
        .bind(now)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Load email relay config
    pub async fn load_email_relay_config(&self) -> Result<Option<EmailRelayConfig>, sqlx::Error> {
        let row: Option<(String,)> =
            sqlx::query_as("SELECT value FROM app_config WHERE key = 'email_relay_config'")
                .fetch_optional(&self.pool)
                .await?;

        if let Some((value,)) = row {
            let (decoded_value, was_plaintext) = decode_config_value_with_status(&value, true)?;
            let config: EmailRelayConfig = serde_json::from_str(&decoded_value)
                .map_err(|e| sqlx::Error::Decode(Box::new(e)))?;
            if was_plaintext {
                let _ = self.save_email_relay_config(&config).await;
            }
            Ok(Some(config))
        } else {
            Ok(None)
        }
    }

    /// Transactionally purge all stored sensitive integration configs (API keys, SMTP/share/
    /// collector/MCP credentials) and custom workbenches, then checkpoint & VACUUM SQLite.
    pub async fn clear_sensitive_configs_and_workbenches(&self) -> Result<(), sqlx::Error> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        sqlx::query(
            "DELETE FROM app_config WHERE key IN (
                'ai_config',
                'ocr_config',
                'email_relay_config',
                'share_config',
                'collector_config',
                'mcp_config'
            )",
        )
        .execute(&mut *tx)
        .await?;

        sqlx::query("DELETE FROM workbenches")
            .execute(&mut *tx)
            .await?;

        tx.commit().await?;

        // Run VACUUM first so rebuilt pages are written, then checkpoint/truncate the WAL
        // so deleted credentials and clipboard plaintext are physically purged from qollect.db.
        let _ = sqlx::query("VACUUM").execute(&self.pool).await;
        let _ = sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
            .execute(&self.pool)
            .await;
        Ok(())
    }
}
