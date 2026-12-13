use std::fs::OpenOptions;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::time::Duration;

const SQLITE_MAGIC: &[u8; 16] = b"SQLite format 3\0";
const QOLLECT_MAGIC: &[u8; 16] = b"QOLLECT_DB\0\0\0\0\0\0";

const HEADER_IO_MAX_ATTEMPTS: usize = 10;
const HEADER_IO_BASE_DELAY_MS: u64 = 60;

fn rewrite_db_header_with_retry(
    db_path: &Path,
    expected_from: &[u8; 16],
    target_to: &[u8; 16],
    op_name: &str,
) -> Result<(), String> {
    if !db_path.exists() {
        return Ok(());
    }

    let mut last_err = String::new();
    for attempt in 1..=HEADER_IO_MAX_ATTEMPTS {
        let step_result: Result<(), std::io::Error> = (|| {
            let mut f = OpenOptions::new().read(true).write(true).open(db_path)?;
            let mut h = [0u8; 16];
            match f.read_exact(&mut h) {
                Ok(()) => {
                    if &h == expected_from {
                        f.seek(SeekFrom::Start(0))?;
                        f.write_all(target_to)?;
                        f.sync_data()?;
                    }
                    Ok(())
                }
                Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => Ok(()),
                Err(e) => Err(e),
            }
        })();

        match step_result {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = e.to_string();
                if attempt < HEADER_IO_MAX_ATTEMPTS {
                    let delay_ms = HEADER_IO_BASE_DELAY_MS * attempt as u64;
                    std::thread::sleep(Duration::from_millis(delay_ms));
                }
            }
        }
    }

    Err(format!(
        "[DB:{}] failed after {} attempts on {:?}: {}",
        op_name, HEADER_IO_MAX_ATTEMPTS, db_path, last_err
    ))
}

/// 启动时：带重试恢复 SQLite header（避免杀软/重启占锁触发 panic abort）
pub fn deobfuscate_db(db_path: &Path) -> Result<(), String> {
    rewrite_db_header_with_retry(db_path, QOLLECT_MAGIC, SQLITE_MAGIC, "deobfuscate")
}

/// 退出时：带重试覆盖为自定义 magic（必须先 checkpoint & close SqlitePool 后再调用）
pub fn obfuscate_db(db_path: &Path) -> Result<(), String> {
    let mut wal_os = db_path.as_os_str().to_os_string();
    wal_os.push("-wal");
    let wal_path = std::path::PathBuf::from(wal_os);
    if let Ok(meta) = std::fs::metadata(&wal_path) {
        if meta.len() > 0 {
            return Err(format!(
                "[DB:obfuscate] refusing to obfuscate {:?} while non-empty WAL exists ({} bytes)",
                db_path,
                meta.len()
            ));
        }
    }
    rewrite_db_header_with_retry(db_path, SQLITE_MAGIC, QOLLECT_MAGIC, "obfuscate")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_idempotent_header_obfuscation() {
        let path = std::env::temp_dir().join(format!(
            "qollect_obfuscate_test_{}.db",
            uuid::Uuid::new_v4()
        ));
        let mut initial = Vec::from(&SQLITE_MAGIC[..]);
        initial.extend_from_slice(b"payload-bytes-stay-untouched");
        std::fs::write(&path, &initial).unwrap();

        obfuscate_db(&path).unwrap();
        let after_obf = std::fs::read(&path).unwrap();
        assert_eq!(&after_obf[..16], QOLLECT_MAGIC);
        assert_eq!(&after_obf[16..], b"payload-bytes-stay-untouched");

        // Second obfuscate is idempotent
        obfuscate_db(&path).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), after_obf);

        // Deobfuscate restores exact SQLite header
        deobfuscate_db(&path).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), initial);

        // Second deobfuscate is idempotent
        deobfuscate_db(&path).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), initial);

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn tolerates_missing_or_short_files_without_panicking() {
        let missing = std::env::temp_dir().join(format!(
            "qollect_missing_{}.db",
            uuid::Uuid::new_v4()
        ));
        assert!(deobfuscate_db(&missing).is_ok());
        assert!(obfuscate_db(&missing).is_ok());

        let short = std::env::temp_dir().join(format!(
            "qollect_short_{}.db",
            uuid::Uuid::new_v4()
        ));
        std::fs::write(&short, b"short").unwrap();
        assert!(deobfuscate_db(&short).is_ok());
        assert!(obfuscate_db(&short).is_ok());
        let _ = std::fs::remove_file(&short);
    }
}
