use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const KEY_FILE_NAME: &str = "config.master.key";
const ENVELOPE_MARKER: &str = "qollect-sealed-v1";

static AUTHORITATIVE_APP_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();
static MASTER_KEY_STATE: OnceLock<Mutex<Option<(PathBuf, [u8; 32])>>> = OnceLock::new();

fn master_key_state() -> &'static Mutex<Option<(PathBuf, [u8; 32])>> {
    MASTER_KEY_STATE.get_or_init(|| Mutex::new(None))
}

/// Initialize secure store with authoritative app data directory from Tauri setup.
pub fn init_secure_store(app_dir: &Path) {
    let _ = AUTHORITATIVE_APP_DATA_DIR.set(app_dir.to_path_buf());
}

/// Return the authoritative application data directory.
pub fn authoritative_app_data_dir() -> PathBuf {
    app_data_dir()
}

/// Purge cached in-memory master key and delete persisted master key file(s).
/// Called during full data reset so previously encrypted credentials cannot be recovered.
pub fn purge_master_key() -> Result<(), String> {
    let mut cache_guard = master_key_state().lock();
    *cache_guard = None;

    let key_path = master_key_path();
    if key_path.exists() {
        fs::remove_file(&key_path).map_err(|e| format!("删除主密钥失败: {}", e))?;
    }

    let legacy_key_path = legacy_app_data_dir().join(KEY_FILE_NAME);
    if legacy_key_path != key_path && legacy_key_path.exists() {
        let _ = fs::remove_file(&legacy_key_path);
    }

    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
struct SealedEnvelope {
    marker: String,
    nonce: String,
    ciphertext: String,
}

fn legacy_app_data_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(appdata).join("com.qollect.clipboard")
    }
    #[cfg(target_os = "linux")]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home).join(".local/share/com.qollect.clipboard")
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home).join("Library/Application Support/com.qollect.clipboard")
    }
}

fn app_data_dir() -> PathBuf {
    if let Some(dir) = AUTHORITATIVE_APP_DATA_DIR.get() {
        return dir.clone();
    }
    legacy_app_data_dir()
}

fn master_key_path() -> PathBuf {
    app_data_dir().join(KEY_FILE_NAME)
}

fn generate_master_key() -> [u8; 32] {
    let key = Aes256Gcm::generate_key(OsRng);
    let mut out = [0u8; 32];
    out.copy_from_slice(&key);
    out
}

fn read_master_key_file(key_path: &Path) -> Result<[u8; 32], String> {
    let encoded = fs::read_to_string(key_path).map_err(|e| format!("读取密钥失败: {}", e))?;
    let decoded = STANDARD
        .decode(encoded.trim())
        .map_err(|e| format!("解析密钥失败: {}", e))?;
    if decoded.len() != 32 {
        return Err("密钥长度无效".to_string());
    }
    let mut key = [0u8; 32];
    key.copy_from_slice(&decoded);
    Ok(key)
}

fn write_key_file_atomically(key_path: &Path, encoded: &str) -> Result<(), std::io::Error> {
    let parent = key_path
        .parent()
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "invalid key path"))?;
    let tmp_path = parent.join(format!("{}.{}.tmp", KEY_FILE_NAME, uuid::Uuid::new_v4().simple()));

    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let write_res = (|| -> Result<(), std::io::Error> {
        let mut file = opts.open(&tmp_path)?;
        file.write_all(encoded.as_bytes())?;
        file.sync_all()?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    // `hard_link` publishes the fully synced key file atomically and fails with AlreadyExists
    // without clobbering a concurrent winner, preventing 0-byte truncated key files on crash.
    // On filesystems that reject hard links (FAT32/exFAT/some SMB/FUSE mounts), fall back to
    // exclusive `create_new` write + `sync_all`.
    let link_res = fs::hard_link(&tmp_path, key_path);
    let _ = fs::remove_file(&tmp_path);
    match link_res {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => Err(err),
        Err(_) => {
            let mut fallback_opts = OpenOptions::new();
            fallback_opts.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                fallback_opts.mode(0o600);
            }
            let mut file = fallback_opts.open(key_path)?;
            file.write_all(encoded.as_bytes())?;
            file.sync_all()?;
            Ok(())
        }
    }
}

fn load_or_create_master_key() -> Result<[u8; 32], String> {
    let key_path = master_key_path();
    let mut cache_guard = master_key_state().lock();

    if let Some((ref cached_path, cached_key)) = *cache_guard {
        if cached_path == &key_path {
            return Ok(cached_key);
        }
    }

    if let Some(parent) = key_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建密钥目录失败: {}", e))?;
    }

    // If key does not exist in authoritative path, attempt migration from legacy path
    if !key_path.exists() {
        let legacy_key_path = legacy_app_data_dir().join(KEY_FILE_NAME);
        if legacy_key_path.exists() && legacy_key_path != key_path {
            if let Ok(content) = fs::read_to_string(&legacy_key_path) {
                match write_key_file_atomically(&key_path, content.trim()) {
                    Ok(()) => {
                        println!(
                            "[SecureStore] Migrated master key from legacy path {:?} to {:?}",
                            legacy_key_path, key_path
                        );
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                    Err(e) => {
                        eprintln!("[SecureStore] Failed to migrate master key: {}", e);
                    }
                }
            }
        }
    }

    if key_path.exists() {
        let key = read_master_key_file(&key_path)?;
        *cache_guard = Some((key_path, key));
        return Ok(key);
    }

    let key = generate_master_key();
    let encoded = STANDARD.encode(key);
    match write_key_file_atomically(&key_path, &encoded) {
        Ok(()) => {
            *cache_guard = Some((key_path, key));
            Ok(key)
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            // Another instance created the file first; read and cache the winning key.
            let existing = read_master_key_file(&key_path)?;
            *cache_guard = Some((key_path, existing));
            Ok(existing)
        }
        Err(e) => Err(format!("写入密钥失败: {}", e)),
    }
}

pub fn seal_json(plain_json: &str) -> Result<String, String> {
    let key = load_or_create_master_key()?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| format!("初始化加密器失败: {}", e))?;

    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);

    let ciphertext = cipher
        .encrypt(&nonce, plain_json.as_bytes())
        .map_err(|e| format!("加密失败: {}", e))?;

    let envelope = SealedEnvelope {
        marker: ENVELOPE_MARKER.to_string(),
        nonce: STANDARD.encode(nonce.as_slice()),
        ciphertext: STANDARD.encode(ciphertext),
    };

    serde_json::to_string(&envelope).map_err(|e| format!("序列化密封数据失败: {}", e))
}

pub fn unseal_json(stored: &str) -> Result<Option<String>, String> {
    let envelope = match serde_json::from_str::<SealedEnvelope>(stored) {
        Ok(v) => v,
        Err(_) => return Ok(None),
    };

    if envelope.marker != ENVELOPE_MARKER {
        return Ok(None);
    }

    let key = load_or_create_master_key()?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| format!("初始化解密器失败: {}", e))?;

    let nonce_vec = STANDARD
        .decode(envelope.nonce.as_bytes())
        .map_err(|e| format!("解析 nonce 失败: {}", e))?;
    if nonce_vec.len() != 12 {
        return Err("nonce 长度无效".to_string());
    }
    let nonce = Nonce::from_slice(&nonce_vec);

    let ciphertext = STANDARD
        .decode(envelope.ciphertext.as_bytes())
        .map_err(|e| format!("解析密文失败: {}", e))?;

    let plaintext = cipher
        .decrypt(nonce, ciphertext.as_ref())
        .map_err(|e| format!("解密失败: {}", e))?;

    String::from_utf8(plaintext)
        .map(Some)
        .map_err(|e| format!("解密结果不是有效 UTF-8: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atomic_key_creation_and_round_trip_encryption_work_reliably() {
        let dir = std::env::temp_dir().join(format!("qollect_sec_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let key_path = dir.join(KEY_FILE_NAME);
        let key = generate_master_key();
        let encoded = STANDARD.encode(key);

        write_key_file_atomically(&key_path, &encoded).unwrap();
        // Second exclusive create must fail with AlreadyExists rather than overwriting key.
        let dup_err = write_key_file_atomically(&key_path, &encoded).unwrap_err();
        assert_eq!(dup_err.kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(read_master_key_file(&key_path).unwrap(), key);

        // Verify unique CSPRNG nonces produce distinct ciphertexts for identical plaintext.
        let cipher = Aes256Gcm::new_from_slice(&key).unwrap();
        let n1 = Aes256Gcm::generate_nonce(&mut OsRng);
        let n2 = Aes256Gcm::generate_nonce(&mut OsRng);
        assert_ne!(n1.as_slice(), n2.as_slice());
        let c1 = cipher.encrypt(&n1, b"secret-payload".as_ref()).unwrap();
        let c2 = cipher.encrypt(&n2, b"secret-payload".as_ref()).unwrap();
        assert_ne!(c1, c2);
        assert_eq!(cipher.decrypt(&n1, c1.as_ref()).unwrap(), b"secret-payload");
        assert_eq!(unseal_json(r#"{"plain":true}"#).unwrap(), None);

        let _ = fs::remove_dir_all(&dir);
    }
}
