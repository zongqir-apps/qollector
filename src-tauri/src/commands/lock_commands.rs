use crate::ai::AIConfig;
use crate::commands::ai_commands::AIState;
use crate::commands::email_commands::EmailState;
use crate::commands::mcp_commands::McpState;
use crate::commands::ocr_commands::OcrState;
use crate::config::secure_store;
use crate::core::app_lock::AppLockState;
use crate::core::clipboard_manager::ClipboardManager;
use crate::email::EmailRelayConfig;
use crate::mcp::McpConfig;
use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::OsRng;
use argon2::password_hash::SaltString;
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use std::sync::Arc;
use tauri::State;

const LEGACY_SALT: &str = "qollect_lock_salt_2024";

fn constant_time_eq_bytes(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn hash_password_legacy(password: &str) -> String {
    let input = format!("{}{}", LEGACY_SALT, password);
    blake3::hash(input.as_bytes()).to_hex().to_string()
}

fn hash_password_v2(password: &str, salt: &[u8; 16]) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(salt);
    hasher.update(password.as_bytes());
    hasher.finalize().to_hex().to_string()
}

fn encode_password_hash(password: &str) -> Result<String, String> {
    let mut salt_bytes = [0u8; 16];
    OsRng.fill_bytes(&mut salt_bytes);
    let salt = SaltString::encode_b64(&salt_bytes)
        .map_err(|e| format!("failed to encode password salt: {}", e))?;
    let hash = Argon2::default()
        .hash_password(password.as_bytes(), salt.as_salt())
        .map_err(|e| format!("failed to hash password: {}", e))?;
    Ok(hash.to_string())
}

fn needs_password_rehash(stored_hash: &str) -> bool {
    !stored_hash.starts_with("$argon2id$")
}

fn verify_password_hash(stored_hash: &str, password: &str) -> bool {
    if stored_hash.starts_with("$argon2") {
        let parsed = match PasswordHash::new(stored_hash) {
            Ok(h) => h,
            Err(_) => return false,
        };
        return Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok();
    }

    if let Some(rest) = stored_hash.strip_prefix("v2:") {
        let mut parts = rest.splitn(2, ':');
        let salt_hex = parts.next().unwrap_or_default();
        let hash_hex = parts.next().unwrap_or_default();
        if salt_hex.is_empty() || hash_hex.is_empty() {
            return false;
        }
        let salt_vec = match hex::decode(salt_hex) {
            Ok(v) => v,
            Err(_) => return false,
        };
        if salt_vec.len() != 16 {
            return false;
        }
        let mut salt = [0u8; 16];
        salt.copy_from_slice(&salt_vec);
        let computed = hash_password_v2(password, &salt);
        return constant_time_eq_bytes(computed.as_bytes(), hash_hex.as_bytes());
    }

    let computed = hash_password_legacy(password);
    constant_time_eq_bytes(computed.as_bytes(), stored_hash.as_bytes())
}

#[derive(serde::Serialize)]
pub struct LockStatus {
    pub has_password: bool,
    pub is_locked: bool,
}

#[tauri::command]
pub async fn get_lock_status(
    ai_state: State<'_, AIState>,
    lock_state: State<'_, Arc<AppLockState>>,
) -> Result<LockStatus, String> {
    let config = ai_state
        .config_repo
        .load_general_config()
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    let has_password = config.lock_password_hash.is_some();
    if !has_password {
        lock_state.unlock();
    }
    Ok(LockStatus {
        has_password,
        is_locked: has_password && lock_state.is_locked(),
    })
}

#[tauri::command]
pub async fn has_lock_password(ai_state: State<'_, AIState>) -> Result<bool, String> {
    let config = ai_state
        .config_repo
        .load_general_config()
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    Ok(config.lock_password_hash.is_some())
}

#[tauri::command]
pub async fn lock_app(
    ai_state: State<'_, AIState>,
    lock_state: State<'_, Arc<AppLockState>>,
) -> Result<bool, String> {
    let config = ai_state
        .config_repo
        .load_general_config()
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    if config.lock_password_hash.is_some() {
        lock_state.lock();
        Ok(true)
    } else {
        lock_state.unlock();
        Ok(false)
    }
}

#[tauri::command]
pub async fn verify_lock_password(
    ai_state: State<'_, AIState>,
    lock_state: State<'_, Arc<AppLockState>>,
    password: String,
) -> Result<bool, String> {
    let _verify_guard = lock_state.lock_verify_gate().await;
    lock_state.check_rate_limit()?;
    let config = ai_state
        .config_repo
        .load_general_config()
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    match config.lock_password_hash.clone() {
        Some(hash) => {
            let hash_for_verify = hash.clone();
            let password_for_verify = password.clone();
            let verified = tokio::task::spawn_blocking(move || {
                verify_password_hash(&hash_for_verify, &password_for_verify)
            })
            .await
            .map_err(|e| format!("password verification task failed: {}", e))?;

            if verified {
                // Transparently upgrade legacy BLAKE3 hashes to Argon2id on successful unlock.
                if needs_password_rehash(&hash) {
                    let pwd_upgrade = password;
                    if let Ok(Ok(upgraded_hash)) =
                        tokio::task::spawn_blocking(move || encode_password_hash(&pwd_upgrade))
                            .await
                    {
                        let _general_guard = ai_state.config_repo.lock_general_config().await;
                        if let Ok(Some(mut latest)) =
                            ai_state.config_repo.load_general_config().await
                        {
                            if latest.lock_password_hash.as_deref() == Some(hash.as_str()) {
                                latest.lock_password_hash = Some(upgraded_hash);
                                let _ = ai_state.config_repo.save_general_config(&latest).await;
                            }
                        }
                    }
                }
                lock_state.record_success();
                Ok(true)
            } else {
                lock_state.record_failure();
                Ok(false)
            }
        }
        None => {
            lock_state.record_success();
            Ok(true)
        }
    }
}

#[tauri::command]
pub async fn set_lock_password(
    ai_state: State<'_, AIState>,
    lock_state: State<'_, Arc<AppLockState>>,
    old_password: String,
    new_password: String,
) -> Result<(), String> {
    lock_state.ensure_unlocked()?;
    let _verify_guard = lock_state.lock_verify_gate().await;
    lock_state.check_rate_limit()?;
    let _general_guard = ai_state.config_repo.lock_general_config().await;
    let mut config = ai_state
        .config_repo
        .load_general_config()
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or_default();

    // 验证旧密码
    if let Some(hash) = config.lock_password_hash.clone() {
        let verified =
            tokio::task::spawn_blocking(move || verify_password_hash(&hash, &old_password))
                .await
                .map_err(|e| format!("password verification task failed: {}", e))?;
        if !verified {
            lock_state.record_failure();
            return Err("旧密码不正确".to_string());
        }
        lock_state.reset_rate_limit();
    }

    // 设置或清除密码
    if new_password.is_empty() {
        config.lock_password_hash = None;
    } else {
        let encoded = tokio::task::spawn_blocking(move || encode_password_hash(&new_password))
            .await
            .map_err(|e| format!("password hashing task failed: {}", e))??;
        config.lock_password_hash = Some(encoded);
    }

    ai_state
        .config_repo
        .save_general_config(&config)
        .await
        .map_err(|e| e.to_string())?;
    if config.lock_password_hash.is_none() {
        lock_state.unlock();
    }
    Ok(())
}

#[tauri::command]
pub async fn reset_all_data(
    ai_state: State<'_, AIState>,
    ocr_state: State<'_, OcrState>,
    email_state: State<'_, EmailState>,
    mcp_state: State<'_, McpState>,
    manager: State<'_, Arc<ClipboardManager>>,
    lock_state: State<'_, Arc<AppLockState>>,
) -> Result<(), String> {
    // Wipe all clipboard data, stored integration secrets, workbenches, temp artifacts,
    // and the encryption master key FIRST; never unlock or clear the lock password if
    // wiping fails, otherwise a failed wipe or forgot-password reset could expose secrets.
    manager.clear_all_data().await?;

    ai_state
        .config_repo
        .clear_sensitive_configs_and_workbenches()
        .await
        .map_err(|e| format!("Failed to clear sensitive configs: {}", e))?;

    // Shut down running MCP server (under lifecycle_lock) and rotate/reset all in-memory credential states.
    {
        let _mcp_lifecycle_guard = mcp_state.lifecycle_lock.lock().await;
        let old_mcp_server = mcp_state.server.lock().await.take();
        if let Some(server) = old_mcp_server {
            server.shutdown().await;
        }
        let mut mcp_cfg = mcp_state.config.lock().await;
        *mcp_cfg = McpConfig::default();
    }
    {
        let default_ai = AIConfig::default();
        *ai_state.config.lock() = default_ai.clone();
        manager.update_ai_config(default_ai);
    }
    {
        *ocr_state.service.lock() = None;
        manager.update_ocr_service(None);
    }
    {
        *email_state.config.lock() = EmailRelayConfig::default();
    }

    secure_store::purge_master_key()?;

    let _general_guard = ai_state.config_repo.lock_general_config().await;
    let mut config = ai_state
        .config_repo
        .load_general_config()
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    config.lock_password_hash = None;
    ai_state
        .config_repo
        .save_general_config(&config)
        .await
        .map_err(|e| e.to_string())?;

    lock_state.unlock();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn argon2id_hash_roundtrip_and_rejects_wrong_password() {
        let encoded = encode_password_hash("s3cr3t-pass!").expect("argon2 hash");
        assert!(encoded.starts_with("$argon2id$"));
        assert!(!needs_password_rehash(&encoded));
        assert!(verify_password_hash(&encoded, "s3cr3t-pass!"));
        assert!(!verify_password_hash(&encoded, "wrong-pass"));
    }

    #[test]
    fn verifies_legacy_v2_and_v1_hashes_and_flags_rehash() {
        let salt = [7u8; 16];
        let v2 = format!("v2:{}:{}", hex::encode(salt), hash_password_v2("legacy2", &salt));
        assert!(needs_password_rehash(&v2));
        assert!(verify_password_hash(&v2, "legacy2"));
        assert!(!verify_password_hash(&v2, "bad"));

        let v1 = hash_password_legacy("legacy1");
        assert!(needs_password_rehash(&v1));
        assert!(verify_password_hash(&v1, "legacy1"));
        assert!(!verify_password_hash(&v1, "bad"));
    }
}
