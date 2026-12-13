use crate::core::models::{ClipboardItem, SearchFilters, Workbench};
use crate::core::tokenizer;
use crate::repository::filter_sql;
use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
    QueryBuilder, Sqlite, SqlitePool,
};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

/// Lightweight struct returned by cleanup queries.
pub struct CleanupTarget {
    pub id: String,
    pub type_: String,
    pub image_paths: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct DatabaseHealthStats {
    pub db_size_bytes: u64,
    pub wal_size_bytes: u64,
    pub shm_size_bytes: u64,
    pub schema_version: i64,
    pub total_items: i64,
    pub pinned_items: i64,
    pub favorite_items: i64,
    pub quick_check_ok: bool,
    pub quick_check_message: String,
}

pub struct ClipboardRepository {
    pool: SqlitePool,
    db_path: PathBuf,
}

const LIGHT_CONTENT_PREVIEW_CHARS: i32 = 4000;
const LIGHT_OCR_PREVIEW_CHARS: i32 = 3000;
const SEARCH_CONTENT_PREVIEW_CHARS: i32 = 2000;
const SEARCH_OCR_PREVIEW_CHARS: i32 = 1200;
const DEFAULT_WORKBENCH_NAME: &str = "default";

fn is_search_cancelled(cancel_token: Option<(&AtomicU64, u64)>) -> bool {
    cancel_token.is_some_and(|(counter, expected)| counter.load(Ordering::Relaxed) != expected)
}

fn search_projection_columns(alias: &str) -> String {
    format!(
        "{a}.id, {a}.type,
         CASE
             WHEN {a}.content IS NOT NULL AND LENGTH({a}.content) > {content_limit}
                 THEN SUBSTR({a}.content, 1, {content_limit})
             ELSE {a}.content
         END as content,
         '' as original_content, {a}.content_hash,
         {a}.image_paths,
         CASE
             WHEN {a}.ocr_text IS NOT NULL AND LENGTH({a}.ocr_text) > {ocr_limit}
                 THEN SUBSTR({a}.ocr_text, 1, {ocr_limit})
             ELSE {a}.ocr_text
         END as ocr_text,
         {a}.code_language, NULL as embedding, {a}.tags, {a}.user_note,
         {a}.metadata, {a}.is_pinned, {a}.is_favorite, {a}.is_deleted,
         {a}.pinned_at, {a}.pin_order, {a}.favorite_order, {a}.workbench_id, {a}.created_at, {a}.updated_at,
         EXISTS(SELECT 1 FROM clipboard_raw_formats WHERE item_id = {a}.id) as has_raw_formats,
         CASE
             WHEN {a}.content IS NOT NULL AND LENGTH({a}.content) > {content_limit}
                 THEN 1 ELSE 0
         END as content_truncated,
         CASE
             WHEN {a}.ocr_text IS NOT NULL AND LENGTH({a}.ocr_text) > {ocr_limit}
                 THEN 1 ELSE 0
         END as ocr_truncated",
        a = alias,
        content_limit = SEARCH_CONTENT_PREVIEW_CHARS,
        ocr_limit = SEARCH_OCR_PREVIEW_CHARS,
    )
}

fn normalize_user_tag(raw: &str) -> Option<String> {
    let normalized = raw.trim();
    if normalized.is_empty()
        || (normalized.len() >= 3 && normalized.as_bytes()[..3].eq_ignore_ascii_case(b"AI:"))
    {
        return None;
    }
    Some(normalized.to_string())
}

fn parse_user_tags(tags_json: Option<&str>) -> HashSet<String> {
    let Some(json) = tags_json else {
        return HashSet::new();
    };

    let parsed: Vec<String> = serde_json::from_str(json).unwrap_or_default();
    parsed
        .into_iter()
        .filter_map(|tag| normalize_user_tag(&tag))
        .collect()
}

fn backup_database_before_migration(
    db_path: &std::path::Path,
    from_version: i64,
    max_retained: usize,
) -> Result<Option<PathBuf>, String> {
    let meta = match std::fs::metadata(db_path) {
        Ok(m) if m.len() > 0 => m,
        _ => return Ok(None),
    };
    let _ = meta;

    let Some(parent) = db_path.parent() else {
        return Ok(None);
    };
    let Some(file_name) = db_path.file_name().and_then(|s| s.to_str()) else {
        return Ok(None);
    };

    let prefix = format!("{}.pre-v", file_name);
    let backup_path = parent.join(format!("{}{}.bak", prefix, from_version));
    std::fs::copy(db_path, &backup_path).map_err(|e| format!("copy failed: {}", e))?;

    // Prune older pre-migration backups, keeping the latest `max_retained` by version number.
    let mut backups: Vec<(i64, PathBuf)> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(parent) {
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if let Some(rest) = name.strip_prefix(&prefix).and_then(|s| s.strip_suffix(".bak")) {
                if let Ok(ver) = rest.parse::<i64>() {
                    backups.push((ver, path));
                }
            }
        }
    }
    backups.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, old_path) in backups.into_iter().skip(max_retained.max(1)) {
        let _ = std::fs::remove_file(old_path);
    }

    Ok(Some(backup_path))
}

impl ClipboardRepository {
    /// 获取数据库连接池的引用
    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }
}

impl ClipboardRepository {
    pub async fn new(db_path: PathBuf) -> Result<Self, sqlx::Error> {
        // Apply per-connection PRAGMAs via SqliteConnectOptions so EVERY connection in the pool
        // (not just 1 out of 5) enforces busy_timeout, foreign_keys, WAL, and synchronous mode.
        let options = SqliteConnectOptions::new()
            .filename(&db_path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(Duration::from_secs(5))
            .synchronous(SqliteSynchronous::Normal)
            .foreign_keys(true)
            .pragma("cache_size", "-32000")
            .pragma("temp_store", "MEMORY")
            .pragma("mmap_size", "134217728");

        let pool = SqlitePoolOptions::new()
            .max_connections(5)
            .connect_with(options)
            .await?;

        let repo = Self { pool, db_path };
        repo.init_database().await?;

        match repo.run_quick_check().await {
            Ok((true, _)) => {}
            Ok((false, msg)) => {
                eprintln!("[DB] startup PRAGMA quick_check warning: {}", msg);
                crate::crash_log::record_lifecycle_event("STARTUP_DB_INTEGRITY_WARN", &msg);
                crate::crash_log::log_runtime("ERROR", "db_integrity", &msg);
            }
            Err(err) => {
                let msg = format!("PRAGMA quick_check failed: {}", err);
                eprintln!("[DB] {}", msg);
                crate::crash_log::log_runtime("WARN", "db_integrity", &msg);
            }
        }

        Ok(repo)
    }

    /// Run a lightweight SQLite integrity check (`PRAGMA quick_check(1)`).
    pub async fn run_quick_check(&self) -> Result<(bool, String), sqlx::Error> {
        let rows: Vec<(String,)> = sqlx::query_as("PRAGMA quick_check(1)")
            .fetch_all(&self.pool)
            .await?;
        if rows.len() == 1 && rows[0].0.eq_ignore_ascii_case("ok") {
            Ok((true, "ok".to_string()))
        } else {
            let summary = rows
                .into_iter()
                .map(|(msg,)| msg)
                .collect::<Vec<_>>()
                .join("; ");
            Ok((
                false,
                if summary.is_empty() {
                    "empty quick_check result".to_string()
                } else {
                    summary
                },
            ))
        }
    }

    /// Collect database storage, row counts, schema version, and optional integrity check stats.
    pub async fn get_health_stats(
        &self,
        run_quick_check: bool,
    ) -> Result<DatabaseHealthStats, sqlx::Error> {
        let db_size_bytes = std::fs::metadata(&self.db_path)
            .map(|m| m.len())
            .unwrap_or(0);

        let mut wal_os = self.db_path.as_os_str().to_os_string();
        wal_os.push("-wal");
        let wal_size_bytes = std::fs::metadata(PathBuf::from(wal_os))
            .map(|m| m.len())
            .unwrap_or(0);

        let mut shm_os = self.db_path.as_os_str().to_os_string();
        shm_os.push("-shm");
        let shm_size_bytes = std::fs::metadata(PathBuf::from(shm_os))
            .map(|m| m.len())
            .unwrap_or(0);

        let schema_version = self.get_schema_version().await.unwrap_or(0);

        let (total_items, pinned_items, favorite_items): (i64, i64, i64) = sqlx::query_as(
            r#"
            SELECT
                COUNT(*),
                COALESCE(SUM(CASE WHEN is_pinned = 1 THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN is_favorite = 1 THEN 1 ELSE 0 END), 0)
            FROM clipboard_items
            WHERE is_deleted = 0
            "#,
        )
        .fetch_one(&self.pool)
        .await?;

        let (quick_check_ok, quick_check_message) = if run_quick_check {
            match self.run_quick_check().await {
                Ok(res) => res,
                Err(err) => (false, format!("quick_check error: {}", err)),
            }
        } else {
            (true, "skipped".to_string())
        };

        Ok(DatabaseHealthStats {
            db_size_bytes,
            wal_size_bytes,
            shm_size_bytes,
            schema_version,
            total_items,
            pinned_items,
            favorite_items,
            quick_check_ok,
            quick_check_message,
        })
    }

    /// Checkpoint WAL and close all SQLite pool connections cleanly before shutdown header obfuscation.
    pub async fn close(&self) {
        for attempt in 0..3 {
            match sqlx::query_as::<_, (i64, i64, i64)>("PRAGMA wal_checkpoint(TRUNCATE)")
                .fetch_one(&self.pool)
                .await
            {
                Ok((0, _, _)) => break,
                Ok((busy, log, checkpointed)) => {
                    eprintln!(
                        "[DB] WAL checkpoint attempt {} reported busy={} (log={}, checkpointed={})",
                        attempt + 1,
                        busy,
                        log,
                        checkpointed
                    );
                    tokio::time::sleep(std::time::Duration::from_millis(40)).await;
                }
                Err(e) => {
                    eprintln!("[DB] WAL checkpoint on shutdown failed: {}", e);
                    break;
                }
            }
        }
        self.pool.close().await;
    }

    /// Current schema version. Bump this when adding new migrations.
    const CURRENT_SCHEMA_VERSION: i64 = 13;

    async fn init_database(&self) -> Result<(), sqlx::Error> {
        // Schema version table (always created first)
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS schema_version (
                version INTEGER NOT NULL,
                applied_at INTEGER NOT NULL
            )
            "#,
        )
        .execute(&self.pool)
        .await?;

        let db_version = self.get_schema_version().await?;
        println!(
            "[Schema] current version: {}, code version: {}",
            db_version,
            Self::CURRENT_SCHEMA_VERSION
        );

        if db_version > Self::CURRENT_SCHEMA_VERSION {
            println!(
                "[Schema] WARNING: database version ({}) is newer than code version ({}). Possible downgrade install. Skipping migrations.",
                db_version, Self::CURRENT_SCHEMA_VERSION
            );
            return Ok(());
        }

        if db_version > 0 && db_version < Self::CURRENT_SCHEMA_VERSION {
            let _ = sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
                .execute(&self.pool)
                .await;
            match backup_database_before_migration(&self.db_path, db_version, 2) {
                Ok(Some(backup_path)) => {
                    println!(
                        "[Schema] created pre-migration backup: {}",
                        backup_path.display()
                    );
                    crate::crash_log::log_runtime(
                        "INFO",
                        "db_migration",
                        &format!(
                            "backed up v{} DB before upgrading to v{}",
                            db_version,
                            Self::CURRENT_SCHEMA_VERSION
                        ),
                    );
                }
                Ok(None) => {}
                Err(err) => {
                    eprintln!("[Schema] pre-migration backup skipped: {}", err);
                    crate::crash_log::log_runtime(
                        "WARN",
                        "db_migration",
                        &format!("pre-migration backup failed: {}", err),
                    );
                }
            }
        }

        if db_version < 1 {
            self.migrate_v0_to_v1().await?;
            self.set_schema_version(1).await?;
            println!("[Schema] migrated to version 1");
        }
        if db_version < 2 {
            self.migrate_v1_to_v2().await?;
            self.set_schema_version(2).await?;
            println!("[Schema] migrated to version 2");
        }
        if db_version < 3 {
            self.migrate_v2_to_v3().await?;
            self.set_schema_version(3).await?;
            println!("[Schema] migrated to version 3");
        }
        if db_version < 4 {
            self.migrate_v3_to_v4().await?;
            self.set_schema_version(4).await?;
            println!("[Schema] migrated to version 4");
        }
        if db_version < 5 {
            self.migrate_v4_to_v5().await?;
            self.set_schema_version(5).await?;
            println!("[Schema] migrated to version 5");
        }
        if db_version < 6 {
            self.migrate_v5_to_v6().await?;
            self.set_schema_version(6).await?;
            println!("[Schema] migrated to version 6");
        }
        if db_version < 7 {
            self.migrate_v6_to_v7().await?;
            self.set_schema_version(7).await?;
            println!("[Schema] migrated to version 7");
        }
        if db_version < 8 {
            self.migrate_v7_to_v8().await?;
            self.set_schema_version(8).await?;
            println!("[Schema] migrated to version 8");
        }
        if db_version < 9 {
            self.migrate_v8_to_v9().await?;
            self.set_schema_version(9).await?;
            println!("[Schema] migrated to version 9: promoted all pinned items to favorite");
        }
        if db_version < 10 {
            self.migrate_v9_to_v10().await?;
            self.set_schema_version(10).await?;
            println!("[Schema] migrated to version 10: normalized abnormal timestamps");
        }
        if db_version < 11 {
            self.migrate_v10_to_v11().await?;
            self.set_schema_version(11).await?;
            println!("[Schema] migrated to version 11: added cleanup and type/updated composite indexes");
        }
        if db_version < 12 {
            self.migrate_v11_to_v12().await?;
            self.set_schema_version(12).await?;
            println!("[Schema] migrated to version 12: added covering search rank and partial user_note indexes");
        }
        if db_version < 13 {
            self.migrate_v12_to_v13().await?;
            self.set_schema_version(13).await?;
            println!("[Schema] migrated to version 13: added cleanup/collector composite indexes and clipboard_fts_map");
        }

        // Always check FTS version and build/upgrade index when needed
        self.migrate_fts_data().await?;

        Ok(())
    }

    /// V12 -> V13: Add composite indexes aligned with updated_at cleanup queries and collector sync,
    /// plus O(log N) item_id -> fts_rowid map to eliminate FTS5 UNINDEXED full-table scans on deletes.
    async fn migrate_v12_to_v13(&self) -> Result<(), sqlx::Error> {
        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_items_cleanup_v2 ON clipboard_items(is_deleted, is_pinned, is_favorite, updated_at, id)",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_items_collector_sync ON clipboard_items(is_deleted, created_at)",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "CREATE TABLE IF NOT EXISTS clipboard_fts_map (item_id TEXT PRIMARY KEY, fts_rowid INTEGER NOT NULL)",
        )
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// V11 -> V12: Add covering index for FTS5 two-phase sorting (avoids main-table overflow page reads)
    /// and partial covering index for non-empty user_note recall (eliminates full-table LIKE scans).
    async fn migrate_v11_to_v12(&self) -> Result<(), sqlx::Error> {
        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_items_search_rank ON clipboard_items(id, is_deleted, is_favorite DESC, updated_at DESC)",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_items_user_note_partial ON clipboard_items(is_deleted, is_favorite DESC, updated_at DESC, id, user_note) WHERE is_deleted = 0 AND user_note IS NOT NULL AND user_note != ''",
        )
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// V10 -> V11: Add composite indexes for auto-cleanup retention scans and type-filtered streams.
    async fn migrate_v10_to_v11(&self) -> Result<(), sqlx::Error> {
        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_items_cleanup ON clipboard_items(is_deleted, is_pinned, is_favorite, created_at)",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_items_type_updated ON clipboard_items(is_deleted, type, updated_at DESC)",
        )
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// V9 -> V10: Normalize abnormal future updated_at / created_at timestamps and millisecond timestamps
    async fn migrate_v9_to_v10(&self) -> Result<(), sqlx::Error> {
        let now = chrono::Utc::now().timestamp();
        let _ = sqlx::query(
            "UPDATE clipboard_items
             SET updated_at = updated_at / 1000
             WHERE updated_at > 100000000000",
        )
        .execute(&self.pool)
        .await;

        let _ = sqlx::query(
            "UPDATE clipboard_items
             SET created_at = created_at / 1000
             WHERE created_at > 100000000000",
        )
        .execute(&self.pool)
        .await;

        let _ = sqlx::query(
            "UPDATE clipboard_items
             SET updated_at = ?
             WHERE updated_at > ?",
        )
        .bind(now)
        .bind(now + 300)
        .execute(&self.pool)
        .await;

        let _ = sqlx::query(
            "UPDATE clipboard_items
             SET created_at = ?
             WHERE created_at > ?",
        )
        .bind(now)
        .bind(now + 300)
        .execute(&self.pool)
        .await;

        Ok(())
    }

    /// V7 -> V8: Remote collector upload state.
    async fn migrate_v7_to_v8(&self) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS collector_uploads (
                item_id TEXT PRIMARY KEY,
                uploaded_at INTEGER NOT NULL
            )
            "#,
        )
        .execute(&self.pool)
        .await?;
        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_collector_uploads_uploaded_at ON collector_uploads(uploaded_at)",
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// V8 -> V9: Promote all workbench pinned items to favorite to prevent data loss.
    async fn migrate_v8_to_v9(&self) -> Result<(), sqlx::Error> {
        sqlx::query(
            "UPDATE clipboard_items
             SET is_favorite = 1
             WHERE is_pinned = 1 AND is_deleted = 0",
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    async fn get_schema_version(&self) -> Result<i64, sqlx::Error> {
        let row: Option<(i64,)> =
            sqlx::query_as("SELECT version FROM schema_version ORDER BY version DESC LIMIT 1")
                .fetch_optional(&self.pool)
                .await?;
        Ok(row.map(|(v,)| v).unwrap_or(0))
    }

    async fn set_schema_version(&self, version: i64) -> Result<(), sqlx::Error> {
        let now = chrono::Utc::now().timestamp();
        sqlx::query("INSERT INTO schema_version (version, applied_at) VALUES (?, ?)")
            .bind(version)
            .bind(now)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// V0 -> V1: Initial tables, indexes, raw formats, sync tables
    async fn migrate_v0_to_v1(&self) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS clipboard_items (
                id TEXT PRIMARY KEY,
                type TEXT NOT NULL,
                content TEXT,
                original_content TEXT,
                content_hash TEXT NOT NULL,
                image_paths TEXT,
                ocr_text TEXT,
                embedding BLOB,
                tags TEXT,
                user_note TEXT,
                metadata TEXT,
                is_pinned INTEGER NOT NULL DEFAULT 0,
                is_favorite INTEGER NOT NULL DEFAULT 0,
                is_deleted INTEGER NOT NULL DEFAULT 0,
                pinned_at INTEGER,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query("CREATE INDEX IF NOT EXISTS idx_content_hash ON clipboard_items(content_hash)")
            .execute(&self.pool)
            .await?;
        sqlx::query("CREATE INDEX IF NOT EXISTS idx_recent_query ON clipboard_items(is_deleted, updated_at DESC)")
            .execute(&self.pool)
            .await?;
        sqlx::query("CREATE INDEX IF NOT EXISTS idx_type ON clipboard_items(type)")
            .execute(&self.pool)
            .await?;
        sqlx::query("CREATE INDEX IF NOT EXISTS idx_is_pinned ON clipboard_items(is_pinned)")
            .execute(&self.pool)
            .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS clipboard_raw_formats (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                item_id TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                data BLOB NOT NULL,
                created_at INTEGER NOT NULL
            )
            "#,
        )
        .execute(&self.pool)
        .await?;
        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_raw_formats_item_id ON clipboard_raw_formats(item_id)",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS sync_paired_devices (
                device_id TEXT PRIMARY KEY,
                device_name TEXT NOT NULL,
                pair_token TEXT NOT NULL,
                last_host TEXT,
                last_port INTEGER,
                created_at_ms INTEGER NOT NULL,
                last_seen_ms INTEGER NOT NULL
            )
            "#,
        )
        .execute(&self.pool)
        .await?;
        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_sync_paired_last_seen ON sync_paired_devices(last_seen_ms DESC)",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS sync_latest_slot (
                slot_id TEXT PRIMARY KEY,
                payload_json TEXT NOT NULL,
                payload_type TEXT NOT NULL,
                source_device_id TEXT NOT NULL,
                source_seq INTEGER NOT NULL,
                logical_ts_ms INTEGER NOT NULL,
                content_hash TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL
            )
            "#,
        )
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// V1 -> V2: Add pinned_at and code_language columns
    async fn migrate_v1_to_v2(&self) -> Result<(), sqlx::Error> {
        let _ = sqlx::query("ALTER TABLE clipboard_items ADD COLUMN pinned_at INTEGER")
            .execute(&self.pool)
            .await;
        let _ = sqlx::query("ALTER TABLE clipboard_items ADD COLUMN code_language TEXT")
            .execute(&self.pool)
            .await;
        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_code_language ON clipboard_items(code_language)",
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// V2 -> V3: FTS5 virtual table + data migration
    async fn migrate_v2_to_v3(&self) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            CREATE VIRTUAL TABLE IF NOT EXISTS clipboard_fts USING fts5(
                item_id UNINDEXED,
                content_tokens,
                ocr_tokens,
                note_tokens,
                title_tokens,
                ai_query_tokens,
                tag_tokens,
                prefix='1 2 3'
            )
            "#,
        )
        .execute(&self.pool)
        .await?;
        self.migrate_fts_data().await?;
        Ok(())
    }

    /// V3 -> V4: Add dedicated workbench pin order column.
    async fn migrate_v3_to_v4(&self) -> Result<(), sqlx::Error> {
        let _ = sqlx::query("ALTER TABLE clipboard_items ADD COLUMN pin_order INTEGER")
            .execute(&self.pool)
            .await;
        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_pinned_order ON clipboard_items(is_deleted, is_pinned, pin_order)",
        )
        .execute(&self.pool)
        .await?;

        // Backfill existing pinned rows so old users keep a stable order after upgrade.
        let pinned_ids = sqlx::query_scalar::<_, String>(
            "SELECT id FROM clipboard_items
             WHERE is_deleted = 0 AND is_pinned = 1
             ORDER BY pinned_at ASC, created_at ASC, id ASC",
        )
        .fetch_all(&self.pool)
        .await?;

        for (idx, id) in pinned_ids.iter().enumerate() {
            sqlx::query("UPDATE clipboard_items SET pin_order = ? WHERE id = ?")
                .bind((idx as i64) + 1)
                .bind(id)
                .execute(&self.pool)
                .await?;
        }

        Ok(())
    }

    /// V4 -> V5: Add dedicated collection favorite order column.
    async fn migrate_v4_to_v5(&self) -> Result<(), sqlx::Error> {
        let _ = sqlx::query("ALTER TABLE clipboard_items ADD COLUMN favorite_order INTEGER")
            .execute(&self.pool)
            .await;
        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_favorite_order ON clipboard_items(is_deleted, is_favorite, favorite_order)",
        )
        .execute(&self.pool)
        .await?;

        // Backfill existing favorites with deterministic order aligned to prior UI sort.
        let favorite_ids = sqlx::query_scalar::<_, String>(
            "SELECT id FROM clipboard_items
             WHERE is_deleted = 0 AND is_favorite = 1
             ORDER BY updated_at DESC, created_at DESC, id DESC",
        )
        .fetch_all(&self.pool)
        .await?;

        for (idx, id) in favorite_ids.iter().enumerate() {
            sqlx::query("UPDATE clipboard_items SET favorite_order = ? WHERE id = ?")
                .bind((idx as i64) + 1)
                .bind(id)
                .execute(&self.pool)
                .await?;
        }

        Ok(())
    }

    /// V5 -> V6: Add manual user tag index table for fast/complete tag dropdown.
    async fn migrate_v5_to_v6(&self) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS user_tag_index (
                tag TEXT PRIMARY KEY,
                updated_at INTEGER NOT NULL
            )
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_user_tag_index_updated_at ON user_tag_index(updated_at DESC)",
        )
        .execute(&self.pool)
        .await?;

        self.rebuild_user_tag_index().await?;
        Ok(())
    }

    async fn rebuild_user_tag_index(&self) -> Result<(), sqlx::Error> {
        sqlx::query("DELETE FROM user_tag_index")
            .execute(&self.pool)
            .await?;

        let now = chrono::Utc::now().timestamp();
        sqlx::query(
            r#"
            INSERT OR REPLACE INTO user_tag_index (tag, updated_at)
            SELECT DISTINCT TRIM(CAST(j.value AS TEXT)) AS tag, ?
            FROM clipboard_items AS ci
            JOIN json_each(ci.tags) AS j
            WHERE ci.is_deleted = 0
              AND ci.tags IS NOT NULL
              AND json_valid(ci.tags) = 1
              AND TRIM(CAST(j.value AS TEXT)) != ''
              AND SUBSTR(UPPER(TRIM(CAST(j.value AS TEXT))), 1, 3) != 'AI:'
            "#,
        )
        .bind(now)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// V6 -> V7: Add multi-workbench support.
    async fn migrate_v6_to_v7(&self) -> Result<(), sqlx::Error> {
        let _ = sqlx::query("ALTER TABLE clipboard_items ADD COLUMN workbench_id TEXT")
            .execute(&self.pool)
            .await;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS workbenches (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                is_default INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )
            "#,
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_clipboard_items_workbench_id ON clipboard_items(workbench_id)",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_workbenches_sort_order ON workbenches(sort_order)",
        )
        .execute(&self.pool)
        .await?;

        let default_workbench_id = self.ensure_default_workbench().await?;

        // Heal any duplicate `is_default = 1` workbenches left by older cross-machine imports
        // before enforcing the single-default partial unique index.
        let extra_defaults: Vec<(String,)> = sqlx::query_as(
            "SELECT id FROM workbenches WHERE is_default = 1 AND id != ?",
        )
        .bind(&default_workbench_id)
        .fetch_all(&self.pool)
        .await?;
        if !extra_defaults.is_empty() {
            let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
            for (dup_id,) in &extra_defaults {
                sqlx::query(
                    "UPDATE clipboard_items SET workbench_id = ? WHERE workbench_id = ?",
                )
                .bind(&default_workbench_id)
                .bind(dup_id)
                .execute(&mut *tx)
                .await?;
                sqlx::query("DELETE FROM workbenches WHERE id = ?")
                    .bind(dup_id)
                    .execute(&mut *tx)
                    .await?;
            }
            tx.commit().await?;
        }

        sqlx::query(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_workbenches_single_default ON workbenches(is_default) WHERE is_default = 1",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "UPDATE clipboard_items
             SET workbench_id = ?
             WHERE is_deleted = 0 AND is_pinned = 1 AND (workbench_id IS NULL OR TRIM(workbench_id) = '')",
        )
        .bind(&default_workbench_id)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    async fn user_tag_exists_in_active_items(&self, tag: &str) -> Result<bool, sqlx::Error> {
        let exists: i64 = sqlx::query_scalar(
            r#"
            SELECT EXISTS (
                SELECT 1
                FROM clipboard_items AS ci
                WHERE ci.is_deleted = 0
                  AND ci.tags IS NOT NULL
                  AND json_valid(ci.tags) = 1
                  AND EXISTS (
                      SELECT 1
                      FROM json_each(ci.tags) AS j
                      WHERE TRIM(CAST(j.value AS TEXT)) = ?
                  )
                LIMIT 1
            )
            "#,
        )
        .bind(tag)
        .fetch_one(&self.pool)
        .await?;

        Ok(exists > 0)
    }

    /// Fast path for inserts where all listed tags are known to exist on the newly inserted active item,
    /// avoiding N full-table `json_each(tags)` scans per clipboard capture.
    async fn record_user_tags_present(
        &self,
        tags: &HashSet<String>,
    ) -> Result<(), sqlx::Error> {
        if tags.is_empty() {
            return Ok(());
        }
        let now = chrono::Utc::now().timestamp();
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        for tag in tags {
            sqlx::query("INSERT OR REPLACE INTO user_tag_index (tag, updated_at) VALUES (?, ?)")
                .bind(tag)
                .bind(now)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    async fn sync_user_tag_index_for_tags(
        &self,
        tags: &HashSet<String>,
    ) -> Result<(), sqlx::Error> {
        if tags.is_empty() {
            return Ok(());
        }

        let now = chrono::Utc::now().timestamp();
        for tag in tags {
            if self.user_tag_exists_in_active_items(tag).await? {
                sqlx::query(
                    "INSERT OR REPLACE INTO user_tag_index (tag, updated_at) VALUES (?, ?)",
                )
                .bind(tag)
                .bind(now)
                .execute(&self.pool)
                .await?;
            } else {
                sqlx::query("DELETE FROM user_tag_index WHERE tag = ?")
                    .bind(tag)
                    .execute(&self.pool)
                    .await?;
            }
        }

        Ok(())
    }

    pub async fn insert(&self, item: &ClipboardItem) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            INSERT INTO clipboard_items (
                id, type, content, original_content, content_hash,
                image_paths, ocr_text, code_language, embedding, tags, user_note,
                metadata, is_pinned, is_favorite, is_deleted,
                pinned_at, pin_order, favorite_order, workbench_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(&item.id)
        .bind(&item.type_)
        .bind(&item.content)
        .bind(&item.original_content)
        .bind(&item.content_hash)
        .bind(&item.image_paths)
        .bind(&item.ocr_text)
        .bind(&item.code_language)
        .bind(&item.embedding)
        .bind(&item.tags)
        .bind(&item.user_note)
        .bind(&item.metadata)
        .bind(item.is_pinned)
        .bind(item.is_favorite)
        .bind(item.is_deleted)
        .bind(item.pinned_at)
        .bind(item.pin_order)
        .bind(item.favorite_order)
        .bind(&item.workbench_id)
        .bind(item.created_at)
        .bind(item.updated_at)
        .execute(&self.pool)
        .await?;

        self.insert_fts(item).await;
        let affected_user_tags = parse_user_tags(item.tags.as_deref());
        self.record_user_tags_present(&affected_user_tags).await?;

        Ok(())
    }

    pub async fn backfill_image_paths_if_missing(
        &self,
        id: &str,
        image_paths: &str,
    ) -> Result<bool, sqlx::Error> {
        let res = sqlx::query(
            "UPDATE clipboard_items SET image_paths = ? WHERE id = ? AND type = 'image' AND (image_paths IS NULL OR TRIM(image_paths) = '')",
        )
        .bind(image_paths)
        .bind(id)
        .execute(&self.pool)
        .await?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn upsert_imported_workbench(&self, wb: &Workbench) -> Result<String, sqlx::Error> {
        if wb.is_default {
            return self.ensure_default_workbench().await;
        }
        sqlx::query(
            "INSERT OR IGNORE INTO workbenches (id, name, is_default, sort_order, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?)",
        )
        .bind(&wb.id)
        .bind(&wb.name)
        .bind(wb.sort_order)
        .bind(wb.created_at)
        .bind(wb.updated_at)
        .execute(&self.pool)
        .await?;
        Ok(wb.id.clone())
    }

    pub async fn find_by_hash(&self, hash: &str) -> Result<Option<ClipboardItem>, sqlx::Error> {
        let item = sqlx::query_as::<_, ClipboardItem>(
            "SELECT * FROM clipboard_items WHERE content_hash = ? AND is_deleted = 0 LIMIT 1",
        )
        .bind(hash)
        .fetch_optional(&self.pool)
        .await?;

        Ok(item)
    }

    pub async fn get_recent(&self, limit: i32) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        let safe_limit = limit.clamp(1, 5000);
        let items = sqlx::query_as::<_, ClipboardItem>(
            "SELECT * FROM clipboard_items WHERE is_deleted = 0 ORDER BY updated_at DESC, id DESC LIMIT ?",
        )
        .bind(safe_limit)
        .fetch_all(&self.pool)
        .await?;

        Ok(items)
    }

    pub async fn get_recent_unuploaded_collector_items(
        &self,
        since: i64,
        limit: i32,
    ) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        let items = sqlx::query_as::<_, ClipboardItem>(
            r#"
            SELECT ci.*
            FROM clipboard_items ci
            LEFT JOIN collector_uploads cu ON cu.item_id = ci.id
            WHERE ci.is_deleted = 0
              AND ci.created_at >= ?
              AND ci.type IN ('text', 'link')
              AND cu.item_id IS NULL
            ORDER BY ci.created_at ASC
            LIMIT ?
            "#,
        )
        .bind(since)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        Ok(items)
    }

    pub async fn count_recent_unuploaded_collector_items(
        &self,
        since: i64,
    ) -> Result<i64, sqlx::Error> {
        sqlx::query_scalar(
            r#"
            SELECT COUNT(*)
            FROM clipboard_items ci
            LEFT JOIN collector_uploads cu ON cu.item_id = ci.id
            WHERE ci.is_deleted = 0
              AND ci.created_at >= ?
              AND ci.type IN ('text', 'link')
              AND cu.item_id IS NULL
            "#,
        )
        .bind(since)
        .fetch_one(&self.pool)
        .await
    }

    pub async fn count_collector_uploads_since(&self, since: i64) -> Result<i64, sqlx::Error> {
        sqlx::query_scalar("SELECT COUNT(*) FROM collector_uploads WHERE uploaded_at >= ?")
            .bind(since)
            .fetch_one(&self.pool)
            .await
    }

    pub async fn mark_collector_uploaded(&self, item_id: &str) -> Result<(), sqlx::Error> {
        let now = chrono::Utc::now().timestamp();
        sqlx::query(
            r#"
            INSERT INTO collector_uploads (item_id, uploaded_at)
            VALUES (?, ?)
            ON CONFLICT(item_id) DO UPDATE SET uploaded_at = excluded.uploaded_at
            "#,
        )
        .bind(item_id)
        .bind(now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn prune_collector_uploads(&self, before: i64) -> Result<(), sqlx::Error> {
        sqlx::query("DELETE FROM collector_uploads WHERE uploaded_at < ?")
            .bind(before)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// 轻量查询：排除 embedding 和 original_content 大字段
    pub async fn get_recent_light(&self, limit: i32) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        let safe_limit = limit.clamp(1, 5000);
        let sql = format!(
            "SELECT id, type,
                    CASE
                        WHEN content IS NOT NULL AND LENGTH(content) > {content_limit}
                            THEN SUBSTR(content, 1, {content_limit})
                        ELSE content
                    END as content,
                    '' as original_content, content_hash,
                    image_paths,
                    CASE
                        WHEN ocr_text IS NOT NULL AND LENGTH(ocr_text) > {ocr_limit}
                            THEN SUBSTR(ocr_text, 1, {ocr_limit})
                        ELSE ocr_text
                    END as ocr_text,
                    code_language, NULL as embedding, tags, user_note,
                    metadata, is_pinned, is_favorite, is_deleted,
                    pinned_at, pin_order, favorite_order, workbench_id, created_at, updated_at,
                    EXISTS(SELECT 1 FROM clipboard_raw_formats WHERE item_id = clipboard_items.id) as has_raw_formats,
                    CASE
                        WHEN content IS NOT NULL AND LENGTH(content) > {content_limit}
                            THEN 1 ELSE 0
                    END as content_truncated,
                    CASE
                        WHEN ocr_text IS NOT NULL AND LENGTH(ocr_text) > {ocr_limit}
                            THEN 1 ELSE 0
                    END as ocr_truncated
             FROM clipboard_items WHERE is_deleted = 0
             ORDER BY updated_at DESC, id DESC LIMIT ?",
            content_limit = LIGHT_CONTENT_PREVIEW_CHARS,
            ocr_limit = LIGHT_OCR_PREVIEW_CHARS,
        );
        let items = sqlx::query_as::<_, ClipboardItem>(&sql)
            .bind(safe_limit)
            .fetch_all(&self.pool)
            .await?;

        Ok(items)
    }

    /// paged query (for loadMore)
    pub async fn get_recent_paged(
        &self,
        limit: i32,
        offset: i32,
    ) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        let safe_limit = limit.clamp(1, 5000);
        let safe_offset = offset.max(0);
        let sql = format!(
            "SELECT id, type,
                    CASE
                        WHEN content IS NOT NULL AND LENGTH(content) > {content_limit}
                            THEN SUBSTR(content, 1, {content_limit})
                        ELSE content
                    END as content,
                    '' as original_content, content_hash,
                    image_paths,
                    CASE
                        WHEN ocr_text IS NOT NULL AND LENGTH(ocr_text) > {ocr_limit}
                            THEN SUBSTR(ocr_text, 1, {ocr_limit})
                        ELSE ocr_text
                    END as ocr_text,
                    code_language, NULL as embedding, tags, user_note,
                    metadata, is_pinned, is_favorite, is_deleted,
                    pinned_at, pin_order, favorite_order, workbench_id, created_at, updated_at,
                    EXISTS(SELECT 1 FROM clipboard_raw_formats WHERE item_id = clipboard_items.id) as has_raw_formats,
                    CASE
                        WHEN content IS NOT NULL AND LENGTH(content) > {content_limit}
                            THEN 1 ELSE 0
                    END as content_truncated,
                    CASE
                        WHEN ocr_text IS NOT NULL AND LENGTH(ocr_text) > {ocr_limit}
                            THEN 1 ELSE 0
                    END as ocr_truncated
             FROM clipboard_items WHERE is_deleted = 0
             ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?",
            content_limit = LIGHT_CONTENT_PREVIEW_CHARS,
            ocr_limit = LIGHT_OCR_PREVIEW_CHARS,
        );
        let items = sqlx::query_as::<_, ClipboardItem>(&sql)
            .bind(safe_limit)
            .bind(safe_offset)
            .fetch_all(&self.pool)
            .await?;

        Ok(items)
    }

    /// Count items by history groups based on `updated_at`.
    pub async fn get_history_group_counts(
        &self,
        start_today: i64,
        start_yesterday: i64,
        start_last7: i64,
    ) -> Result<(i64, i64, i64, i64), sqlx::Error> {
        let (today, yesterday, last7, older) = sqlx::query_as::<_, (i64, i64, i64, i64)>(
            r#"
            SELECT
                COALESCE(SUM(CASE WHEN updated_at >= ? THEN 1 ELSE 0 END), 0) AS today_count,
                COALESCE(SUM(CASE WHEN updated_at >= ? AND updated_at < ? THEN 1 ELSE 0 END), 0) AS yesterday_count,
                COALESCE(SUM(CASE WHEN updated_at >= ? AND updated_at < ? THEN 1 ELSE 0 END), 0) AS last7_count,
                COALESCE(SUM(CASE WHEN updated_at < ? THEN 1 ELSE 0 END), 0) AS older_count
            FROM clipboard_items
            WHERE is_deleted = 0
            "#,
        )
        .bind(start_today)
        .bind(start_yesterday)
        .bind(start_today)
        .bind(start_last7)
        .bind(start_yesterday)
        .bind(start_last7)
        .fetch_one(&self.pool)
        .await?;

        Ok((today, yesterday, last7, older))
    }

    pub async fn get_user_tags(
        &self,
        query: Option<&str>,
        limit: i32,
        only_favorite: bool,
        only_pinned: bool,
    ) -> Result<Vec<String>, sqlx::Error> {
        let normalized_limit = limit.clamp(1, 200);
        let normalized_query = query.unwrap_or("").trim().to_ascii_lowercase();

        if !only_favorite && !only_pinned {
            if normalized_query.is_empty() {
                let tags = sqlx::query_scalar::<_, String>(
                    "SELECT tag FROM user_tag_index
                     ORDER BY updated_at DESC, tag COLLATE NOCASE ASC
                     LIMIT ?",
                )
                .bind(normalized_limit)
                .fetch_all(&self.pool)
                .await?;
                return Ok(tags);
            }

            let like_pattern = filter_sql::like_contains_pattern(&normalized_query);
            let tags = sqlx::query_scalar::<_, String>(
                "SELECT tag FROM user_tag_index
                 WHERE LOWER(tag) LIKE ? ESCAPE '\\'
                 ORDER BY updated_at DESC, tag COLLATE NOCASE ASC
                 LIMIT ?",
            )
            .bind(like_pattern)
            .bind(normalized_limit)
            .fetch_all(&self.pool)
            .await?;
            return Ok(tags);
        }

        let like_pattern = filter_sql::like_contains_pattern(&normalized_query);
        let empty_query = normalized_query.is_empty();
        let tags = sqlx::query_scalar::<_, String>(
            r#"
            SELECT tag
            FROM (
                SELECT
                    TRIM(CAST(j.value AS TEXT)) AS tag,
                    MAX(ci.updated_at) AS latest_updated_at
                FROM clipboard_items AS ci
                JOIN json_each(ci.tags) AS j
                WHERE ci.is_deleted = 0
                  AND ci.tags IS NOT NULL
                  AND json_valid(ci.tags) = 1
                  AND TRIM(CAST(j.value AS TEXT)) != ''
                  AND SUBSTR(UPPER(TRIM(CAST(j.value AS TEXT))), 1, 3) != 'AI:'
                  AND (? = 0 OR ci.is_favorite = 1)
                  AND (? = 0 OR ci.is_pinned = 1)
                  AND (? = 1 OR LOWER(CAST(j.value AS TEXT)) LIKE ? ESCAPE '\')
                GROUP BY TRIM(CAST(j.value AS TEXT))
            ) AS t
            ORDER BY latest_updated_at DESC, tag COLLATE NOCASE ASC
            LIMIT ?
            "#,
        )
        .bind(only_favorite)
        .bind(only_pinned)
        .bind(empty_query)
        .bind(&like_pattern)
        .bind(normalized_limit)
        .fetch_all(&self.pool)
        .await?;

        Ok(tags)
    }

    pub async fn clear_user_tag_index(&self) -> Result<(), sqlx::Error> {
        sqlx::query("DELETE FROM user_tag_index")
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    fn rank_search_results(items: &mut [ClipboardItem], query: &str) {
        let lower_query = query.trim().to_lowercase();
        items.sort_by_cached_key(|item| {
            let note_score: u8 = if let Some(ref note) = item.user_note {
                let lower_note = note.trim().to_lowercase();
                if !lower_query.is_empty() && lower_note == lower_query {
                    3 // Exact alias/note match
                } else if !lower_query.is_empty() && lower_note.starts_with(&lower_query) {
                    2 // Prefix alias/note match
                } else if !lower_query.is_empty() && lower_note.contains(&lower_query) {
                    1 // Contains in note
                } else {
                    0
                }
            } else {
                0
            };
            let fav_score: u8 = if item.is_favorite { 1 } else { 0 };
            std::cmp::Reverse((note_score, fav_score, item.updated_at))
        });
    }

    pub async fn search(
        &self,
        query: &str,
        filters: &SearchFilters,
        limit: i32,
    ) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        self.search_with_generation(query, filters, limit, None)
            .await
    }

    pub async fn search_with_generation(
        &self,
        query: &str,
        filters: &SearchFilters,
        limit: i32,
        cancel_token: Option<(&AtomicU64, u64)>,
    ) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        if limit <= 0 || is_search_cancelled(cancel_token) {
            return Ok(vec![]);
        }
        let limit = limit.clamp(1, 5000);

        // When there's a query, combine fast partial-index note recall + unified FTS5
        // (which now indexes content, ocr, note, title, AI queries, translations, AND tags).
        let mut merged_items: Vec<ClipboardItem> = Vec::new();
        let mut seen_ids: HashSet<String> = HashSet::new();
        let mut run_like_fallback = query.is_empty();

        if !query.is_empty() {
            // 1. Note / alias recall via partial covering index (scans only non-empty user_note rows)
            if let Ok(note_results) = self.search_notes_like(query, filters, limit).await {
                for item in note_results {
                    if seen_ids.insert(item.id.clone()) {
                        merged_items.push(item);
                    }
                }
            }

            if is_search_cancelled(cancel_token) {
                return Ok(vec![]);
            }

            // 2. Unified two-phase FTS5 search (covers content, OCR, notes, titles, AI intents, and tags)
            let mut fts_failed = false;
            let mut fts_skipped_no_tokens = false;
            match self.search_fts(query, filters, limit).await {
                Ok((results, had_tokens)) => {
                    fts_skipped_no_tokens = !had_tokens;
                    for item in results {
                        if seen_ids.insert(item.id.clone()) {
                            merged_items.push(item);
                        }
                    }
                }
                Err(e) => {
                    fts_failed = true;
                    eprintln!("[FTS] search failed, falling back to LIKE: {}", e);
                }
            }

            // Always run LIKE fallback if FTS failed OR query had zero indexable FTS tokens
            // (e.g. single-char emoji/symbols like 🔥/¥/✓), even if notes matched partially.
            if !fts_failed && !fts_skipped_no_tokens && !merged_items.is_empty() {
                Self::rank_search_results(&mut merged_items, query);
                merged_items.truncate(limit as usize);
                return Ok(merged_items);
            }

            // Single-character alphanumeric queries are answered by FTS5 prefix='1 2 3' + CJK tokens;
            // only fall back to LIKE for 1-char queries when FTS failed or had no indexable tokens.
            if !fts_failed && !fts_skipped_no_tokens && query.chars().count() < 2 {
                return Ok(vec![]);
            }
            if is_search_cancelled(cancel_token) {
                return Ok(vec![]);
            }
            run_like_fallback = true;
        }

        if !run_like_fallback || is_search_cancelled(cancel_token) {
            return Ok(merged_items);
        }

        // Fallback (structured-only filter, FTS error/empty-token, OR >=2-char mid-word substring miss): two-phase CTE.
        let mut qb = QueryBuilder::<Sqlite>::new(
            "WITH top_ids AS (SELECT id, is_favorite, updated_at FROM clipboard_items WHERE is_deleted = 0",
        );

        filter_sql::push_common_search_filters(&mut qb, filters, &filter_sql::DIRECT_COLUMNS);

        if !query.is_empty() {
            let pattern = filter_sql::like_contains_pattern(query);
            let lower_pattern = filter_sql::like_contains_pattern(&query.to_ascii_lowercase());
            qb.push(" AND (content LIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" ESCAPE '\\' OR ocr_text LIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" ESCAPE '\\' OR user_note LIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" ESCAPE '\\' OR metadata LIKE ");
            qb.push_bind(pattern);
            qb.push(" ESCAPE '\\' OR (tags IS NOT NULL AND tags != '[]' AND LOWER(tags) LIKE ");
            qb.push_bind(lower_pattern);
            qb.push(" ESCAPE '\\'))");
        }

        if !query.is_empty() {
            qb.push(" ORDER BY is_favorite DESC, updated_at DESC, id DESC LIMIT ");
        } else {
            qb.push(" ORDER BY updated_at DESC, id DESC LIMIT ");
        }
        qb.push_bind(limit);
        qb.push(") SELECT ");
        qb.push(search_projection_columns("ci"));
        qb.push(" FROM top_ids t INNER JOIN clipboard_items ci ON ci.id = t.id ORDER BY ");
        if !query.is_empty() {
            qb.push("t.is_favorite DESC, t.updated_at DESC, t.id DESC");
        } else {
            qb.push("t.updated_at DESC, t.id DESC");
        }

        let like_items = qb
            .build_query_as::<ClipboardItem>()
            .fetch_all(&self.pool)
            .await?;

        for item in like_items {
            if seen_ids.insert(item.id.clone()) {
                merged_items.push(item);
            }
        }

        if !query.is_empty() {
            Self::rank_search_results(&mut merged_items, query);
            merged_items.truncate(limit as usize);
        }

        Ok(merged_items)
    }

    /// Lightweight ID-only search used by CollectionBoard to avoid serializing megabytes
    /// of clipboard bodies/OCR over IPC when the caller already holds the favorite items.
    pub async fn search_ids(
        &self,
        query: &str,
        filters: &SearchFilters,
        limit: i32,
        cancel_token: Option<(&AtomicU64, u64)>,
    ) -> Result<Vec<String>, sqlx::Error> {
        if limit <= 0 || is_search_cancelled(cancel_token) {
            return Ok(vec![]);
        }
        let limit = limit.clamp(1, 6000);

        let mut merged_ids: Vec<String> = Vec::new();
        let mut seen_ids: HashSet<String> = HashSet::new();
        let mut run_like_fallback = query.is_empty();

        if !query.is_empty() {
            if let Ok(note_ids) = self.search_note_ids_like(query, filters, limit).await {
                for id in note_ids {
                    if seen_ids.insert(id.clone()) {
                        merged_ids.push(id);
                    }
                }
            }

            if is_search_cancelled(cancel_token) {
                return Ok(vec![]);
            }

            let mut fts_failed = false;
            let mut fts_skipped_no_tokens = false;
            match self.search_fts_ids(query, filters, limit).await {
                Ok((fts_ids, had_tokens)) => {
                    fts_skipped_no_tokens = !had_tokens;
                    for id in fts_ids {
                        if seen_ids.insert(id.clone()) {
                            merged_ids.push(id);
                        }
                    }
                }
                Err(e) => {
                    fts_failed = true;
                    eprintln!("[FTS] search_ids failed, falling back to LIKE: {}", e);
                }
            }

            if !fts_failed && !fts_skipped_no_tokens && !merged_ids.is_empty() {
                merged_ids.truncate(limit as usize);
                return Ok(merged_ids);
            }

            if !fts_failed && !fts_skipped_no_tokens && query.chars().count() < 2 {
                return Ok(vec![]);
            }
            if is_search_cancelled(cancel_token) {
                return Ok(vec![]);
            }
            run_like_fallback = true;
        }

        if !run_like_fallback || is_search_cancelled(cancel_token) {
            return Ok(merged_ids);
        }

        let mut qb = QueryBuilder::<Sqlite>::new(
            "SELECT id FROM clipboard_items WHERE is_deleted = 0",
        );
        filter_sql::push_common_search_filters(&mut qb, filters, &filter_sql::DIRECT_COLUMNS);

        if !query.is_empty() {
            let pattern = filter_sql::like_contains_pattern(query);
            let lower_pattern = filter_sql::like_contains_pattern(&query.to_ascii_lowercase());
            qb.push(" AND (content LIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" ESCAPE '\\' OR ocr_text LIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" ESCAPE '\\' OR user_note LIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" ESCAPE '\\' OR metadata LIKE ");
            qb.push_bind(pattern);
            qb.push(" ESCAPE '\\' OR (tags IS NOT NULL AND tags != '[]' AND LOWER(tags) LIKE ");
            qb.push_bind(lower_pattern);
            qb.push(" ESCAPE '\\')) ORDER BY is_favorite DESC, updated_at DESC, id DESC LIMIT ");
        } else {
            qb.push(" ORDER BY updated_at DESC, id DESC LIMIT ");
        }
        qb.push_bind(limit);

        let rows: Vec<(String,)> = qb.build_query_as().fetch_all(&self.pool).await?;
        for (id,) in rows {
            if seen_ids.insert(id.clone()) {
                merged_ids.push(id);
            }
        }
        merged_ids.truncate(limit as usize);
        Ok(merged_ids)
    }

    async fn search_note_ids_like(
        &self,
        query: &str,
        filters: &SearchFilters,
        limit: i32,
    ) -> Result<Vec<String>, sqlx::Error> {
        if query.is_empty() || limit <= 0 {
            return Ok(vec![]);
        }

        let pattern = filter_sql::like_contains_pattern(&query.to_ascii_lowercase());
        let mut qb = QueryBuilder::<Sqlite>::new(
            "SELECT id FROM clipboard_items WHERE is_deleted = 0 AND user_note IS NOT NULL AND user_note != ''",
        );
        filter_sql::push_common_search_filters(&mut qb, filters, &filter_sql::DIRECT_COLUMNS);
        qb.push(" AND LOWER(user_note) LIKE ");
        qb.push_bind(pattern);
        qb.push(" ESCAPE '\\' ORDER BY is_favorite DESC, updated_at DESC, id DESC LIMIT ");
        qb.push_bind(limit);

        let rows: Vec<(String,)> = qb.build_query_as().fetch_all(&self.pool).await?;
        Ok(rows.into_iter().map(|(id,)| id).collect())
    }

    async fn search_notes_like(
        &self,
        query: &str,
        filters: &SearchFilters,
        limit: i32,
    ) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        if query.is_empty() || limit <= 0 {
            return Ok(vec![]);
        }

        let pattern = filter_sql::like_contains_pattern(&query.to_ascii_lowercase());
        // Phase 1 uses the partial covering index idx_items_user_note_partial without touching
        // main-table overflow pages; Phase 2 projects preview columns only for matched rows.
        let mut qb = QueryBuilder::<Sqlite>::new(
            "WITH top_ids AS (SELECT id, is_favorite, updated_at FROM clipboard_items WHERE is_deleted = 0 AND user_note IS NOT NULL AND user_note != ''",
        );
        filter_sql::push_common_search_filters(&mut qb, filters, &filter_sql::DIRECT_COLUMNS);
        qb.push(" AND LOWER(user_note) LIKE ");
        qb.push_bind(pattern);
        qb.push(" ESCAPE '\\' ORDER BY is_favorite DESC, updated_at DESC, id DESC LIMIT ");
        qb.push_bind(limit);
        qb.push(") SELECT ");
        qb.push(search_projection_columns("ci"));
        qb.push(" FROM top_ids t INNER JOIN clipboard_items ci ON ci.id = t.id ORDER BY t.is_favorite DESC, t.updated_at DESC, t.id DESC");

        let items = qb
            .build_query_as::<ClipboardItem>()
            .fetch_all(&self.pool)
            .await?;

        Ok(items)
    }

    pub async fn update(&self, item: &ClipboardItem) -> Result<(), sqlx::Error> {
        let previous_tags: Option<String> =
            sqlx::query_scalar("SELECT tags FROM clipboard_items WHERE id = ?")
                .bind(&item.id)
                .fetch_optional(&self.pool)
                .await?
                .flatten();

        let should_update_content = item.content_updated;
        let recomputed_hash = if should_update_content && item.type_ != "image" {
            item.content
                .as_deref()
                .map(ClipboardItem::calculate_text_hash)
        } else {
            None
        };
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        sqlx::query(
            r#"
            UPDATE clipboard_items SET
                content = CASE WHEN ? THEN ? ELSE content END,
                original_content = CASE WHEN ? THEN ? ELSE original_content END,
                content_hash = COALESCE(?, content_hash),
                tags = ?, user_note = ?, code_language = ?, metadata = ?,
                is_pinned = ?, is_favorite = ?, pinned_at = ?, workbench_id = ?, updated_at = ?
            WHERE id = ? AND is_deleted = 0
            "#,
        )
        .bind(should_update_content)
        .bind(&item.content)
        .bind(should_update_content)
        .bind(&item.content)
        .bind(&recomputed_hash)
        .bind(&item.tags)
        .bind(&item.user_note)
        .bind(&item.code_language)
        .bind(&item.metadata)
        .bind(item.is_pinned)
        .bind(item.is_favorite)
        .bind(item.pinned_at)
        .bind(&item.workbench_id)
        .bind(item.updated_at)
        .bind(&item.id)
        .execute(&mut *tx)
        .await?;

        // When the user edits a rich-text item's body, purge stale HTML/RTF raw formats
        // atomically so future copy/paste uses the edited text instead of pre-edit HTML/RTF.
        if should_update_content {
            sqlx::query("DELETE FROM clipboard_raw_formats WHERE item_id = ?")
                .bind(&item.id)
                .execute(&mut *tx)
                .await?;
        }

        tx.commit().await?;

        let mut affected_user_tags = parse_user_tags(previous_tags.as_deref());
        affected_user_tags.extend(parse_user_tags(item.tags.as_deref()));
        self.sync_user_tag_index_for_tags(&affected_user_tags)
            .await?;

        if let Ok(Some(latest)) = self.find_by_id(&item.id).await {
            self.update_fts(&latest).await;
        }

        Ok(())
    }

    pub async fn update_input_snapshot(
        &self,
        item_id: &str,
        content: &str,
        content_hash: &str,
        metadata: &str,
        updated_at: i64,
    ) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            UPDATE clipboard_items SET
                content = ?, original_content = ?, content_hash = ?, metadata = ?,
                updated_at = ?
            WHERE id = ?
            "#,
        )
        .bind(content)
        .bind(content)
        .bind(content_hash)
        .bind(metadata)
        .bind(updated_at)
        .bind(item_id)
        .execute(&self.pool)
        .await?;

        // The same item id may have been uploaded while an IME was still composing.
        // Mark it pending again so the collector can send the final text.
        sqlx::query("DELETE FROM collector_uploads WHERE item_id = ?")
            .bind(item_id)
            .execute(&self.pool)
            .await?;

        if let Ok(Some(item)) = self.find_by_id(item_id).await {
            self.update_fts(&item).await;
        }
        // Keep usage-driven favorite_order auto-promotion consistent with `touch()`.
        self.touch(item_id).await?;

        Ok(())
    }

    pub async fn update_duplicate_text_content(
        &self,
        item_id: &str,
        clean_content: &str,
    ) -> Result<(), sqlx::Error> {
        let now = chrono::Utc::now().timestamp();
        let clean_hash = ClipboardItem::calculate_text_hash(clean_content);
        sqlx::query(
            r#"
            UPDATE clipboard_items SET
                content = ?, original_content = ?, content_hash = ?, updated_at = ?
            WHERE id = ?
            "#,
        )
        .bind(clean_content)
        .bind(clean_content)
        .bind(&clean_hash)
        .bind(now)
        .bind(item_id)
        .execute(&self.pool)
        .await?;

        if let Ok(Some(item)) = self.find_by_id(item_id).await {
            self.update_fts(&item).await;
        }
        // Keep usage-driven favorite_order auto-promotion consistent with `touch()`.
        self.touch(item_id).await?;

        Ok(())
    }

    pub async fn delete(&self, id: &str) -> Result<(), sqlx::Error> {
        let existing_tags: Option<String> =
            sqlx::query_scalar("SELECT tags FROM clipboard_items WHERE id = ? AND is_deleted = 0")
                .bind(id)
                .fetch_optional(&self.pool)
                .await?
                .flatten();

        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        Self::delete_fts_entry_in_tx(&mut tx, id).await?;
        sqlx::query("DELETE FROM clipboard_raw_formats WHERE item_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM collector_uploads WHERE item_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM clipboard_items WHERE id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;

        let affected_user_tags = parse_user_tags(existing_tags.as_deref());
        self.sync_user_tag_index_for_tags(&affected_user_tags)
            .await?;

        Ok(())
    }

    /// Automatically clean up truncated fragment item in recent history if an assembled/full text supersedes it.
    pub async fn cleanup_truncated_prefix(
        &self,
        assembled_text: &str,
        window_seconds: i64,
    ) -> Result<Option<String>, sqlx::Error> {
        let min_created_at = chrono::Utc::now().timestamp() - window_seconds;
        let candidates = sqlx::query_as::<_, ClipboardItem>(
            r#"
            SELECT * FROM clipboard_items 
            WHERE is_deleted = 0 
              AND is_pinned = 0 
              AND is_favorite = 0 
              AND type = 'text'
              AND created_at >= ?
            ORDER BY created_at DESC, updated_at DESC 
            LIMIT 3
            "#,
        )
        .bind(min_created_at)
        .fetch_all(&self.pool)
        .await?;

        for candidate in candidates {
            if let Some(content) = &candidate.content {
                if content.len() >= 1000
                    && content.len() < assembled_text.len()
                    && assembled_text.starts_with(content)
                {
                    println!(
                        "[ChunkProtocol] Found matching truncated fragment item '{}' (len: {}), cleaning up in favor of assembled text (len: {})",
                        candidate.id,
                        content.len(),
                        assembled_text.len()
                    );
                    self.delete(&candidate.id).await?;
                    return Ok(Some(candidate.id));
                }
            }
        }

        Ok(None)
    }

    pub async fn update_ocr_text(&self, id: &str, ocr_text: &str) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            UPDATE clipboard_items SET
                ocr_text = ?, updated_at = ?
            WHERE id = ?
            "#,
        )
        .bind(ocr_text)
        .bind(chrono::Utc::now().timestamp())
        .bind(id)
        .execute(&self.pool)
        .await?;

        // Re-index FTS for this item
        if let Ok(Some(item)) = self.find_by_id(id).await {
            self.update_fts(&item).await;
        }

        Ok(())
    }

    pub async fn update_metadata_only(&self, id: &str, metadata: &str) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            UPDATE clipboard_items SET
                metadata = ?
            WHERE id = ?
            "#,
        )
        .bind(metadata)
        .bind(id)
        .execute(&self.pool)
        .await?;

        // Re-index FTS so AI titles, summaries, retrieval queries, and link preview titles
        // become immediately searchable without waiting for an app restart.
        if let Ok(Some(item)) = self.find_by_id(id).await {
            self.update_fts(&item).await;
        }

        Ok(())
    }

    pub async fn update_code_language(
        &self,
        id: &str,
        code_language: &str,
    ) -> Result<(), sqlx::Error> {
        // Update ONLY code_language without touching updated_at/tags/notes/favorite/pin
        // so background syntax detection never reorders history or clobbers user edits.
        sqlx::query(
            r#"
            UPDATE clipboard_items SET
                code_language = ?
            WHERE id = ? AND is_deleted = 0
            "#,
        )
        .bind(code_language)
        .bind(id)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    pub async fn touch(&self, id: &str) -> Result<(), sqlx::Error> {
        let now = chrono::Utc::now().timestamp();
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;

        let item: Option<(bool, Option<i64>)> = sqlx::query_as(
            "SELECT is_favorite, favorite_order FROM clipboard_items WHERE id = ? AND is_deleted = 0",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;

        if let Some((true, current_order)) = item {
            match current_order {
                Some(order) if order > 1 => {
                    sqlx::query(
                        "UPDATE clipboard_items
                         SET favorite_order = favorite_order + 1
                         WHERE is_deleted = 0 AND is_favorite = 1 AND favorite_order > 0 AND favorite_order < ? AND id != ?",
                    )
                    .bind(order)
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;

                    sqlx::query(
                        "UPDATE clipboard_items
                         SET favorite_order = 1, updated_at = ?
                         WHERE id = ?",
                    )
                    .bind(now)
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
                }
                Some(1) => {
                    sqlx::query("UPDATE clipboard_items SET updated_at = ? WHERE id = ?")
                        .bind(now)
                        .bind(id)
                        .execute(&mut *tx)
                        .await?;
                }
                None | Some(_) => {
                    sqlx::query(
                        "UPDATE clipboard_items
                         SET favorite_order = CASE
                           WHEN favorite_order IS NULL OR favorite_order <= 0 THEN 2
                           ELSE favorite_order + 1
                         END
                         WHERE is_deleted = 0 AND is_favorite = 1 AND id != ?",
                    )
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;

                    sqlx::query(
                        "UPDATE clipboard_items
                         SET favorite_order = 1, updated_at = ?
                         WHERE id = ?",
                    )
                    .bind(now)
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
                }
            }
        } else {
            sqlx::query("UPDATE clipboard_items SET updated_at = ? WHERE id = ?")
                .bind(now)
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }

        tx.commit().await?;
        Ok(())
    }

    pub async fn find_by_id(&self, id: &str) -> Result<Option<ClipboardItem>, sqlx::Error> {
        let item = sqlx::query_as::<_, ClipboardItem>(
            "SELECT * FROM clipboard_items WHERE id = ? AND is_deleted = 0 LIMIT 1",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;

        Ok(item)
    }

    pub async fn ensure_default_workbench(&self) -> Result<String, sqlx::Error> {
        if let Some(existing_id) = sqlx::query_scalar::<_, String>(
            "SELECT id FROM workbenches WHERE is_default = 1 ORDER BY sort_order ASC, created_at ASC LIMIT 1",
        )
        .fetch_optional(&self.pool)
        .await?
        {
            return Ok(existing_id);
        }

        let now = chrono::Utc::now().timestamp();
        let workbench_id = uuid::Uuid::new_v4().to_string();
        // Use INSERT OR IGNORE so concurrent initializers racing on `idx_workbenches_single_default`
        // safely resolve to the single authoritative default workbench row.
        sqlx::query(
            "INSERT OR IGNORE INTO workbenches (id, name, is_default, sort_order, created_at, updated_at)
             VALUES (?, ?, 1, 1, ?, ?)",
        )
        .bind(&workbench_id)
        .bind(DEFAULT_WORKBENCH_NAME)
        .bind(now)
        .bind(now)
        .execute(&self.pool)
        .await?;

        sqlx::query_scalar::<_, String>(
            "SELECT id FROM workbenches WHERE is_default = 1 ORDER BY sort_order ASC, created_at ASC LIMIT 1",
        )
        .fetch_one(&self.pool)
        .await
    }

    pub async fn get_default_workbench(&self) -> Result<Workbench, sqlx::Error> {
        let default_id = self.ensure_default_workbench().await?;
        self.find_workbench_by_id(&default_id)
            .await?
            .ok_or(sqlx::Error::RowNotFound)
    }

    pub async fn find_workbench_by_id(&self, id: &str) -> Result<Option<Workbench>, sqlx::Error> {
        let workbench =
            sqlx::query_as::<_, Workbench>("SELECT * FROM workbenches WHERE id = ? LIMIT 1")
                .bind(id)
                .fetch_optional(&self.pool)
                .await?;

        Ok(workbench)
    }

    pub async fn list_workbenches(&self) -> Result<Vec<Workbench>, sqlx::Error> {
        self.ensure_default_workbench().await?;
        let workbenches = sqlx::query_as::<_, Workbench>(
            "SELECT * FROM workbenches
             ORDER BY is_default DESC, sort_order ASC, created_at ASC, id ASC",
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(workbenches)
    }

    pub async fn create_workbench(&self, name: &str) -> Result<Workbench, sqlx::Error> {
        let trimmed_name = name.trim();
        let now = chrono::Utc::now().timestamp();
        let workbench_id = uuid::Uuid::new_v4().to_string();
        let next_sort_order =
            sqlx::query_scalar::<_, Option<i64>>("SELECT MAX(sort_order) FROM workbenches")
                .fetch_one(&self.pool)
                .await?
                .unwrap_or(0)
                + 1;

        sqlx::query(
            "INSERT INTO workbenches (id, name, is_default, sort_order, created_at, updated_at)
             VALUES (?, ?, 0, ?, ?, ?)",
        )
        .bind(&workbench_id)
        .bind(trimmed_name)
        .bind(next_sort_order)
        .bind(now)
        .bind(now)
        .execute(&self.pool)
        .await?;

        Ok(Workbench {
            id: workbench_id,
            name: trimmed_name.to_string(),
            is_default: false,
            sort_order: next_sort_order,
            created_at: now,
            updated_at: now,
        })
    }

    pub async fn rename_workbench(&self, id: &str, name: &str) -> Result<(), sqlx::Error> {
        let now = chrono::Utc::now().timestamp();
        sqlx::query(
            "UPDATE workbenches
             SET name = ?, updated_at = ?
             WHERE id = ? AND is_default = 0",
        )
        .bind(name.trim())
        .bind(now)
        .bind(id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn delete_workbench(&self, id: &str) -> Result<String, sqlx::Error> {
        let default_workbench_id = self.ensure_default_workbench().await?;
        if id == default_workbench_id {
            return Err(sqlx::Error::RowNotFound);
        }

        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;

        let source_exists = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM workbenches WHERE id = ? AND is_default = 0",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        if source_exists == 0 {
            return Err(sqlx::Error::RowNotFound);
        }

        // Normalize legacy default workbench rows alongside migrated items so pin_order stays contiguous.
        sqlx::query(
            "UPDATE clipboard_items
             SET workbench_id = ?
             WHERE is_deleted = 0 AND (
               workbench_id = ?
               OR (is_pinned = 1 AND (workbench_id IS NULL OR TRIM(workbench_id) = '' OR workbench_id = 'default'))
             )",
        )
        .bind(&default_workbench_id)
        .bind(id)
        .execute(&mut *tx)
        .await?;

        let merged_ids = sqlx::query_scalar::<_, String>(
            "SELECT id FROM clipboard_items
             WHERE is_deleted = 0 AND is_pinned = 1 AND workbench_id = ?
             ORDER BY
               CASE WHEN pin_order IS NULL OR pin_order <= 0 THEN 1 ELSE 0 END ASC,
               pin_order ASC,
               pinned_at DESC,
               created_at DESC,
               id DESC",
        )
        .bind(&default_workbench_id)
        .fetch_all(&mut *tx)
        .await?;

        for (idx, item_id) in merged_ids.iter().enumerate() {
            sqlx::query("UPDATE clipboard_items SET pin_order = ? WHERE id = ?")
                .bind((idx as i64) + 1)
                .bind(item_id)
                .execute(&mut *tx)
                .await?;
        }

        sqlx::query("DELETE FROM workbenches WHERE id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;

        tx.commit().await?;
        Ok(default_workbench_id)
    }

    /// 获取所有置顶项,按置顶时间排序(最早的在前)
    pub async fn get_pinned_items(&self) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        let items = sqlx::query_as::<_, ClipboardItem>(
            "SELECT * FROM clipboard_items WHERE is_deleted = 0 AND is_pinned = 1 ORDER BY pinned_at ASC"
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(items)
    }

    pub async fn get_pinned_items_in_workbench(
        &self,
        workbench_id: &str,
    ) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        let default_workbench_id = self.ensure_default_workbench().await?;
        let is_default = workbench_id == default_workbench_id || workbench_id == "default";

        let items = sqlx::query_as::<_, ClipboardItem>(
            "SELECT * FROM clipboard_items
             WHERE is_deleted = 0 AND is_pinned = 1 AND (
               workbench_id = ? OR (? = 1 AND (workbench_id IS NULL OR TRIM(workbench_id) = '' OR workbench_id = 'default'))
             )
             ORDER BY pinned_at ASC, created_at ASC, id ASC",
        )
        .bind(if is_default { &default_workbench_id } else { workbench_id })
        .bind(if is_default { 1 } else { 0 })
        .fetch_all(&self.pool)
        .await?;

        Ok(items)
    }

    /// Return pinned items in persisted workbench order.
    pub async fn get_workbench_pinned_items(
        &self,
        workbench_id: &str,
    ) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        let default_workbench_id = self.ensure_default_workbench().await?;
        let is_default = workbench_id == default_workbench_id || workbench_id == "default";

        if is_default {
            // Self-healing backfill for any legacy or unassigned pinned items
            let _ = sqlx::query(
                "UPDATE clipboard_items
                 SET workbench_id = ?
                 WHERE is_deleted = 0 AND is_pinned = 1 AND (workbench_id IS NULL OR TRIM(workbench_id) = '' OR workbench_id = 'default')",
            )
            .bind(&default_workbench_id)
            .execute(&self.pool)
            .await;
        }

        let items = sqlx::query_as::<_, ClipboardItem>(
            "SELECT * FROM clipboard_items
             WHERE is_deleted = 0 AND is_pinned = 1 AND (
               workbench_id = ? OR (? = 1 AND (workbench_id IS NULL OR TRIM(workbench_id) = '' OR workbench_id = 'default'))
             )
             ORDER BY
               CASE WHEN pin_order IS NULL OR pin_order <= 0 THEN 1 ELSE 0 END ASC,
               pin_order ASC,
               pinned_at DESC,
               created_at DESC,
               id DESC",
        )
        .bind(if is_default { &default_workbench_id } else { workbench_id })
        .bind(if is_default { 1 } else { 0 })
        .fetch_all(&self.pool)
        .await?;

        Ok(items)
    }

    /// Return favorite items in persisted collection order.
    pub async fn get_collection_favorite_items(&self) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        let items = sqlx::query_as::<_, ClipboardItem>(
            "SELECT * FROM clipboard_items
             WHERE is_deleted = 0 AND is_favorite = 1
             ORDER BY
               CASE WHEN favorite_order IS NULL OR favorite_order <= 0 THEN 1 ELSE 0 END ASC,
               favorite_order ASC,
               updated_at DESC,
               created_at DESC,
               id DESC",
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(items)
    }

    /// 取消指定项的置顶状态
    pub async fn unpin(&self, id: &str) -> Result<(), sqlx::Error> {
        sqlx::query(
            "UPDATE clipboard_items
             SET is_pinned = 0, pinned_at = NULL, pin_order = NULL, workbench_id = NULL
             WHERE id = ?",
        )
        .bind(id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn set_pinned(
        &self,
        id: &str,
        pinned: bool,
        workbench_id: Option<&str>,
    ) -> Result<(), sqlx::Error> {
        if pinned {
            let target_workbench_id = workbench_id.ok_or(sqlx::Error::RowNotFound)?;
            let default_workbench_id = self.ensure_default_workbench().await?;
            let is_default = target_workbench_id == default_workbench_id || target_workbench_id == "default";
            let resolved_wb = if is_default {
                default_workbench_id.as_str()
            } else {
                target_workbench_id
            };
            let pinned_at = chrono::Utc::now().timestamp();
            let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
            if is_default {
                sqlx::query(
                    "UPDATE clipboard_items
                     SET workbench_id = ?
                     WHERE is_deleted = 0 AND is_pinned = 1 AND (workbench_id IS NULL OR TRIM(workbench_id) = '' OR workbench_id = 'default')",
                )
                .bind(resolved_wb)
                .execute(&mut *tx)
                .await?;
            }
            sqlx::query(
                "UPDATE clipboard_items
                 SET pin_order = CASE
                   WHEN pin_order IS NULL OR pin_order <= 0 THEN 2
                   ELSE pin_order + 1
                 END
                 WHERE is_deleted = 0 AND is_pinned = 1 AND workbench_id = ? AND id != ?",
            )
            .bind(resolved_wb)
            .bind(id)
            .execute(&mut *tx)
            .await?;
            sqlx::query(
                "UPDATE clipboard_items
                 SET is_pinned = 1,
                     pinned_at = ?,
                     pin_order = 1,
                     workbench_id = ?
                 WHERE id = ?",
            )
            .bind(pinned_at)
            .bind(resolved_wb)
            .bind(id)
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            return Ok(());
        }

        sqlx::query(
            "UPDATE clipboard_items
             SET is_pinned = 0, pinned_at = NULL, pin_order = NULL, workbench_id = NULL
             WHERE id = ?",
        )
        .bind(id)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Atomically evict oldest pinned item(s) beyond `max_pinned` and pin `id` in `workbench_id`
    /// within a single SQLite transaction so crashes or errors never leave an evicted item unpinned
    /// without pinning the new one.
    pub async fn set_pinned_with_limit(
        &self,
        id: &str,
        workbench_id: &str,
        max_pinned: usize,
    ) -> Result<(), sqlx::Error> {
        let default_workbench_id = self.ensure_default_workbench().await?;
        let is_default = workbench_id == default_workbench_id || workbench_id == "default";
        let resolved_wb = if is_default {
            default_workbench_id.as_str()
        } else {
            workbench_id
        };
        let pinned_at = chrono::Utc::now().timestamp();
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;

        if is_default {
            sqlx::query(
                "UPDATE clipboard_items
                 SET workbench_id = ?
                 WHERE is_deleted = 0 AND is_pinned = 1 AND (workbench_id IS NULL OR TRIM(workbench_id) = '' OR workbench_id = 'default')",
            )
            .bind(resolved_wb)
            .execute(&mut *tx)
            .await?;
        }

        if max_pinned > 0 {
            let existing_ids: Vec<String> = sqlx::query_scalar(
                "SELECT id FROM clipboard_items
                 WHERE is_deleted = 0 AND is_pinned = 1 AND workbench_id = ? AND id != ?
                 ORDER BY pinned_at ASC, created_at ASC, id ASC",
            )
            .bind(resolved_wb)
            .bind(id)
            .fetch_all(&mut *tx)
            .await?;

            if existing_ids.len() >= max_pinned {
                let evict_count = existing_ids.len() - max_pinned + 1;
                for evict_id in existing_ids.iter().take(evict_count) {
                    sqlx::query(
                        "UPDATE clipboard_items
                         SET is_pinned = 0, pinned_at = NULL, pin_order = NULL, workbench_id = NULL
                         WHERE id = ?",
                    )
                    .bind(evict_id)
                    .execute(&mut *tx)
                    .await?;
                }
            }
        }

        sqlx::query(
            "UPDATE clipboard_items
             SET pin_order = CASE
               WHEN pin_order IS NULL OR pin_order <= 0 THEN 2
               ELSE pin_order + 1
             END
             WHERE is_deleted = 0 AND is_pinned = 1 AND workbench_id = ? AND id != ?",
        )
        .bind(resolved_wb)
        .bind(id)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "UPDATE clipboard_items
             SET is_pinned = 1,
                 pinned_at = ?,
                 pin_order = 1,
                 workbench_id = ?
             WHERE id = ?",
        )
        .bind(pinned_at)
        .bind(resolved_wb)
        .bind(id)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;
        Ok(())
    }

    pub async fn reorder_workbench_pinned_items(
        &self,
        workbench_id: &str,
        ordered_ids: &[String],
    ) -> Result<(), sqlx::Error> {
        let existing_ids = self
            .get_workbench_pinned_items(workbench_id)
            .await?
            .into_iter()
            .map(|item| item.id)
            .collect::<Vec<String>>();

        if existing_ids.is_empty() {
            return Ok(());
        }

        let existing_set = existing_ids.iter().cloned().collect::<HashSet<String>>();

        let mut normalized = Vec::with_capacity(existing_ids.len());
        let mut seen = HashSet::new();

        for id in ordered_ids {
            if !existing_set.contains(id) {
                continue;
            }
            if seen.insert(id.clone()) {
                normalized.push(id.clone());
            }
        }

        for id in existing_ids {
            if seen.insert(id.clone()) {
                normalized.push(id);
            }
        }

        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        for (idx, id) in normalized.iter().enumerate() {
            sqlx::query("UPDATE clipboard_items SET pin_order = ? WHERE id = ?")
                .bind((idx as i64) + 1)
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;

        Ok(())
    }

    pub async fn set_favorite(&self, id: &str, favorite: bool) -> Result<(), sqlx::Error> {
        let now = chrono::Utc::now().timestamp();
        if favorite {
            let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
            sqlx::query(
                "UPDATE clipboard_items
                 SET favorite_order = CASE
                   WHEN favorite_order IS NULL OR favorite_order <= 0 THEN 2
                   ELSE favorite_order + 1
                 END
                 WHERE is_deleted = 0 AND is_favorite = 1 AND id != ?",
            )
            .bind(id)
            .execute(&mut *tx)
            .await?;
            sqlx::query(
                "UPDATE clipboard_items
                 SET is_favorite = 1,
                     favorite_order = 1,
                     updated_at = ?
                 WHERE id = ?",
            )
            .bind(now)
            .bind(id)
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            return Ok(());
        }

        sqlx::query(
            "UPDATE clipboard_items
             SET is_favorite = 0, favorite_order = NULL, updated_at = ?
             WHERE id = ?",
        )
        .bind(now)
        .bind(id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn reorder_collection_favorite_items(
        &self,
        ordered_ids: &[String],
    ) -> Result<(), sqlx::Error> {
        let existing_ids = self
            .get_collection_favorite_items()
            .await?
            .into_iter()
            .map(|item| item.id)
            .collect::<Vec<String>>();

        if existing_ids.is_empty() {
            return Ok(());
        }

        let existing_set = existing_ids.iter().cloned().collect::<HashSet<String>>();

        let mut normalized = Vec::with_capacity(existing_ids.len());
        let mut seen = HashSet::new();

        for id in ordered_ids {
            if !existing_set.contains(id) {
                continue;
            }
            if seen.insert(id.clone()) {
                normalized.push(id.clone());
            }
        }

        for id in existing_ids {
            if seen.insert(id.clone()) {
                normalized.push(id);
            }
        }

        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        for (idx, id) in normalized.iter().enumerate() {
            sqlx::query("UPDATE clipboard_items SET favorite_order = ? WHERE id = ?")
                .bind((idx as i64) + 1)
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;

        Ok(())
    }

    // ========== Raw Formats CRUD ==========

    /// Insert raw clipboard format data (zstd-compressed off the async worker) atomically for an item.
    pub async fn insert_raw_formats(
        &self,
        item_id: &str,
        formats: &[(String, Vec<u8>)],
    ) -> Result<(), sqlx::Error> {
        if formats.is_empty() {
            return Ok(());
        }
        let owned_formats = formats.to_vec();
        let compressed_formats = tokio::task::spawn_blocking(move || {
            owned_formats
                .into_iter()
                .map(|(mime_type, data)| {
                    let compressed =
                        zstd::encode_all(data.as_slice(), 3).unwrap_or(data);
                    (mime_type, compressed)
                })
                .collect::<Vec<_>>()
        })
        .await
        .map_err(|e| {
            sqlx::Error::Io(std::io::Error::new(
                std::io::ErrorKind::Other,
                format!("zstd compress task failed: {}", e),
            ))
        })?;

        let now = chrono::Utc::now().timestamp();
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        for (mime_type, compressed) in compressed_formats {
            sqlx::query(
                "INSERT INTO clipboard_raw_formats (item_id, mime_type, data, created_at) VALUES (?, ?, ?, ?)",
            )
            .bind(item_id)
            .bind(&mime_type)
            .bind(&compressed)
            .bind(now)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Get raw clipboard format data for an item (zstd-decompressed off the async worker).
    pub async fn get_raw_formats(
        &self,
        item_id: &str,
    ) -> Result<Vec<(String, Vec<u8>)>, sqlx::Error> {
        let rows: Vec<(String, Vec<u8>)> =
            sqlx::query_as("SELECT mime_type, data FROM clipboard_raw_formats WHERE item_id = ?")
                .bind(item_id)
                .fetch_all(&self.pool)
                .await?;

        if rows.is_empty() {
            return Ok(Vec::new());
        }

        tokio::task::spawn_blocking(move || {
            let mut results = Vec::with_capacity(rows.len());
            for (mime_type, compressed) in rows {
                match zstd::decode_all(compressed.as_slice()) {
                    Ok(decompressed) => results.push((mime_type, decompressed)),
                    Err(_) => {
                        // Fallback: treat as uncompressed (migration safety)
                        results.push((mime_type, compressed));
                    }
                }
            }
            results
        })
        .await
        .map_err(|e| {
            sqlx::Error::Io(std::io::Error::new(
                std::io::ErrorKind::Other,
                format!("zstd decompress task failed: {}", e),
            ))
        })
    }

    /// Batch-fetch all raw clipboard formats in a single query (decompressed off the async worker).
    pub async fn get_all_raw_formats_map(
        &self,
    ) -> Result<std::collections::HashMap<String, Vec<(String, Vec<u8>)>>, sqlx::Error> {
        let rows: Vec<(String, String, Vec<u8>)> = sqlx::query_as(
            "SELECT item_id, mime_type, data FROM clipboard_raw_formats",
        )
        .fetch_all(&self.pool)
        .await?;

        tokio::task::spawn_blocking(move || {
            let mut map: std::collections::HashMap<String, Vec<(String, Vec<u8>)>> =
                std::collections::HashMap::new();
            for (item_id, mime_type, compressed) in rows {
                let data = zstd::decode_all(compressed.as_slice()).unwrap_or(compressed);
                map.entry(item_id).or_default().push((mime_type, data));
            }
            map
        })
        .await
        .map_err(|e| {
            sqlx::Error::Io(std::io::Error::new(
                std::io::ErrorKind::Other,
                format!("zstd batch decompress task failed: {}", e),
            ))
        })
    }

    /// Delete all raw format data for an item.
    pub async fn delete_raw_formats(&self, item_id: &str) -> Result<(), sqlx::Error> {
        sqlx::query("DELETE FROM clipboard_raw_formats WHERE item_id = ?")
            .bind(item_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Delete all raw format data (for clear_all_items).
    pub async fn delete_all_raw_formats(&self) -> Result<(), sqlx::Error> {
        sqlx::query("DELETE FROM clipboard_raw_formats")
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    // ========== FTS5 Full-Text Search ==========

    /// FTS index version — bump this when tokenizer logic or FTS schema changes to trigger rebuild.
    /// v6: adds `clipboard_fts_map(item_id -> fts_rowid)` for O(log N) VACUUM-safe FTS deletes/updates.
    const FTS_VERSION: i64 = 6;

    async fn delete_fts_entry_in_tx(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        item_id: &str,
    ) -> Result<(), sqlx::Error> {
        let mapped_rowid: Option<i64> =
            sqlx::query_scalar("SELECT fts_rowid FROM clipboard_fts_map WHERE item_id = ?")
                .bind(item_id)
                .fetch_optional(&mut **tx)
                .await?;

        if let Some(fts_rowid) = mapped_rowid {
            sqlx::query("DELETE FROM clipboard_fts WHERE rowid = ?")
                .bind(fts_rowid)
                .execute(&mut **tx)
                .await?;
            sqlx::query("DELETE FROM clipboard_fts_map WHERE item_id = ?")
                .bind(item_id)
                .execute(&mut **tx)
                .await?;
        }
        Ok(())
    }

    async fn migrate_fts_data(&self) -> Result<(), sqlx::Error> {
        // Ensure mapping table exists even on freshly created DBs before FTS rebuild check.
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS clipboard_fts_map (item_id TEXT PRIMARY KEY, fts_rowid INTEGER NOT NULL)",
        )
        .execute(&self.pool)
        .await?;

        // Track FTS index version in app_config-style pragma
        let _ = sqlx::query(
            "CREATE TABLE IF NOT EXISTS _fts_meta (key TEXT PRIMARY KEY, value INTEGER)",
        )
        .execute(&self.pool)
        .await;

        let stored_version: Option<(i64,)> =
            sqlx::query_as("SELECT value FROM _fts_meta WHERE key = 'fts_version'")
                .fetch_optional(&self.pool)
                .await?;

        let need_rebuild = match stored_version {
            Some((v,)) if v >= Self::FTS_VERSION => false,
            _ => true,
        };

        if !need_rebuild {
            return Ok(());
        }

        // Drop and recreate table with latest column definition (includes tag_tokens + prefix index)
        sqlx::query("DROP TABLE IF EXISTS clipboard_fts")
            .execute(&self.pool)
            .await?;
        sqlx::query("DELETE FROM clipboard_fts_map")
            .execute(&self.pool)
            .await?;

        sqlx::query(
            r#"
            CREATE VIRTUAL TABLE IF NOT EXISTS clipboard_fts USING fts5(
                item_id UNINDEXED,
                content_tokens,
                ocr_tokens,
                note_tokens,
                title_tokens,
                ai_query_tokens,
                tag_tokens,
                prefix='1 2 3'
            )
            "#,
        )
        .execute(&self.pool)
        .await?;

        let item_count: (i64,) =
            sqlx::query_as("SELECT COUNT(*) FROM clipboard_items WHERE is_deleted = 0")
                .fetch_one(&self.pool)
                .await?;

        if item_count.0 > 0 {
            println!(
                "[FTS] Building index v{} for {} items...",
                Self::FTS_VERSION,
                item_count.0
            );

            const BATCH_SIZE: i64 = 500;
            let mut last_rowid: i64 = 0;
            let mut total_indexed: usize = 0;

            loop {
                let batch: Vec<(
                    i64,
                    String,
                    Option<String>,
                    Option<String>,
                    Option<String>,
                    Option<String>,
                    Option<String>,
                )> = sqlx::query_as(
                    "SELECT rowid, id, content, ocr_text, user_note, metadata, tags
                     FROM clipboard_items
                     WHERE rowid > ? AND is_deleted = 0
                     ORDER BY rowid ASC
                     LIMIT ?",
                )
                .bind(last_rowid)
                .bind(BATCH_SIZE)
                .fetch_all(&self.pool)
                .await?;

                if batch.is_empty() {
                    break;
                }

                last_rowid = batch.last().map(|row| row.0).unwrap_or(last_rowid);
                let batch_len = batch.len();

                let tokenized_rows = tokio::task::spawn_blocking(move || {
                    batch
                        .into_iter()
                        .map(|(_, id, content, ocr_text, user_note, metadata, tags)| {
                            let (
                                content_tokens,
                                ocr_tokens,
                                note_tokens,
                                title_tokens,
                                query_tokens,
                                tag_tokens,
                            ) = Self::build_fts_tokens(
                                content.as_deref(),
                                ocr_text.as_deref(),
                                user_note.as_deref(),
                                metadata.as_deref(),
                                tags.as_deref(),
                            );
                            (
                                id,
                                content_tokens,
                                ocr_tokens,
                                note_tokens,
                                title_tokens,
                                query_tokens,
                                tag_tokens,
                            )
                        })
                        .collect::<Vec<_>>()
                })
                .await
                .map_err(|e| {
                    sqlx::Error::Io(std::io::Error::new(
                        std::io::ErrorKind::Other,
                        format!("FTS tokenize batch task failed: {}", e),
                    ))
                })?;

                let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
                for (
                    id,
                    content_tokens,
                    ocr_tokens,
                    note_tokens,
                    title_tokens,
                    query_tokens,
                    tag_tokens,
                ) in &tokenized_rows
                {
                    let ins_res = sqlx::query(
                        "INSERT INTO clipboard_fts (item_id, content_tokens, ocr_tokens, note_tokens, title_tokens, ai_query_tokens, tag_tokens) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    )
                    .bind(id)
                    .bind(content_tokens)
                    .bind(ocr_tokens)
                    .bind(note_tokens)
                    .bind(title_tokens)
                    .bind(query_tokens)
                    .bind(tag_tokens)
                    .execute(&mut *tx)
                    .await?;
                    sqlx::query(
                        "INSERT OR REPLACE INTO clipboard_fts_map (item_id, fts_rowid) VALUES (?, ?)",
                    )
                    .bind(id)
                    .bind(ins_res.last_insert_rowid())
                    .execute(&mut *tx)
                    .await?;
                }
                tx.commit().await?;
                total_indexed += batch_len;
            }

            println!("[FTS] Index build complete: {} items", total_indexed);
        }

        // Store version
        sqlx::query("INSERT OR REPLACE INTO _fts_meta (key, value) VALUES ('fts_version', ?)")
            .bind(Self::FTS_VERSION)
            .execute(&self.pool)
            .await?;

        Ok(())
    }

    fn build_fts_tokens(
        content: Option<&str>,
        ocr_text: Option<&str>,
        user_note: Option<&str>,
        metadata: Option<&str>,
        tags: Option<&str>,
    ) -> (String, String, String, String, String, String) {
        let content_tokens = tokenizer::tokenize(content.unwrap_or(""));
        let ocr_tokens = tokenizer::tokenize(ocr_text.unwrap_or(""));
        let note_tokens = tokenizer::tokenize(user_note.unwrap_or(""));

        let mut title_parts: Vec<String> = Vec::new();
        let mut query_tokens = String::new();

        if let Some(metadata_str) = metadata {
            if let Ok(meta_val) = serde_json::from_str::<serde_json::Value>(metadata_str) {
                if let Some(app) = meta_val.get("source_app").and_then(|v| v.as_str()) {
                    title_parts.push(app.to_string());
                }
                if let Some(win_title) = meta_val.get("window_title").and_then(|v| v.as_str()) {
                    title_parts.push(win_title.to_string());
                }
                if let Some(naming_title) = meta_val
                    .get("naming")
                    .and_then(|n| n.get("title"))
                    .and_then(|v| v.as_str())
                {
                    title_parts.push(naming_title.to_string());
                }
                if let Some(link_title) = meta_val
                    .get("link_preview")
                    .and_then(|lp| lp.get("title"))
                    .and_then(|v| v.as_str())
                {
                    title_parts.push(link_title.to_string());
                }
                if let Some(retrieval) = meta_val.get("ai_retrieval") {
                    if let Some(summary) = retrieval.get("summary").and_then(|v| v.as_str()) {
                        title_parts.push(summary.to_string());
                    }
                    if let Some(queries) = retrieval.get("queries").and_then(|v| v.as_array()) {
                        let query_strings: Vec<&str> =
                            queries.iter().filter_map(|q| q.as_str()).collect();
                        if !query_strings.is_empty() {
                            query_tokens = tokenizer::tokenize(&query_strings.join(" "));
                        }
                    }
                }
                if let Some(translated_text) = meta_val
                    .get("translation")
                    .and_then(|tr| tr.get("text"))
                    .and_then(|v| v.as_str())
                {
                    let trimmed = translated_text.trim();
                    if !trimmed.is_empty() {
                        title_parts.push(trimmed.to_string());
                    }
                }
            }
        }

        let mut tag_parts: Vec<String> = Vec::new();
        if let Some(tags_json) = tags {
            if let Ok(parsed_tags) = serde_json::from_str::<Vec<String>>(tags_json) {
                for raw_tag in parsed_tags {
                    let trimmed = raw_tag.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    tag_parts.push(trimmed.to_string());
                    if let Some(stripped) = trimmed
                        .strip_prefix("AI:")
                        .or_else(|| trimmed.strip_prefix("ai:"))
                    {
                        let clean = stripped.trim();
                        if !clean.is_empty() {
                            tag_parts.push(clean.to_string());
                        }
                    }
                }
            }
        }

        let combined_titles = title_parts.join(" ");
        let title_tokens = tokenizer::tokenize(&combined_titles);
        let tag_tokens = if tag_parts.is_empty() {
            String::new()
        } else {
            tokenizer::tokenize(&tag_parts.join(" "))
        };
        (
            content_tokens,
            ocr_tokens,
            note_tokens,
            title_tokens,
            query_tokens,
            tag_tokens,
        )
    }

    async fn insert_fts(&self, item: &ClipboardItem) {
        // Always replace atomically via delete+insert inside BEGIN IMMEDIATE so concurrent
        // insert/update tasks can never leave duplicate item_id rows in clipboard_fts.
        self.update_fts(item).await;
    }

    async fn update_fts(&self, item: &ClipboardItem) {
        let content_owned = item.content.clone();
        let ocr_owned = item.ocr_text.clone();
        let note_owned = item.user_note.clone();
        let metadata_owned = item.metadata.clone();
        let tags_owned = item.tags.clone();

        let Ok((content_tokens, ocr_tokens, note_tokens, title_tokens, query_tokens, tag_tokens)) =
            tokio::task::spawn_blocking(move || {
                Self::build_fts_tokens(
                    content_owned.as_deref(),
                    ocr_owned.as_deref(),
                    note_owned.as_deref(),
                    metadata_owned.as_deref(),
                    tags_owned.as_deref(),
                )
            })
            .await
        else {
            eprintln!("[FTS] tokenize blocking task panicked for {}", item.id);
            return;
        };

        if let Ok(mut tx) = self.pool.begin_with("BEGIN IMMEDIATE").await {
            let del_res = Self::delete_fts_entry_in_tx(&mut tx, &item.id).await;
            let ins_res = sqlx::query(
                "INSERT INTO clipboard_fts (item_id, content_tokens, ocr_tokens, note_tokens, title_tokens, ai_query_tokens, tag_tokens) VALUES (?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&item.id)
            .bind(&content_tokens)
            .bind(&ocr_tokens)
            .bind(&note_tokens)
            .bind(&title_tokens)
            .bind(&query_tokens)
            .bind(&tag_tokens)
            .execute(&mut *tx)
            .await;

            match (del_res, ins_res) {
                (Ok(()), Ok(result)) => {
                    let map_res = sqlx::query(
                        "INSERT OR REPLACE INTO clipboard_fts_map (item_id, fts_rowid) VALUES (?, ?)",
                    )
                    .bind(&item.id)
                    .bind(result.last_insert_rowid())
                    .execute(&mut *tx)
                    .await;
                    if map_res.is_ok() {
                        if let Err(e) = tx.commit().await {
                            eprintln!("[FTS] transactional commit failed for {}: {}", item.id, e);
                        }
                    } else {
                        eprintln!("[FTS] failed to persist clipboard_fts_map for {}", item.id);
                    }
                }
                _ => {
                    eprintln!("[FTS] transactional update failed for {}", item.id);
                }
            }
        }
    }

    async fn search_fts_ids(
        &self,
        query: &str,
        filters: &SearchFilters,
        limit: i32,
    ) -> Result<(Vec<String>, bool), sqlx::Error> {
        let query_owned = query.to_string();
        let match_expr = tokio::task::spawn_blocking(move || {
            tokenizer::tokenize_for_query(&query_owned)
        })
        .await
        .unwrap_or_default();
        if match_expr.is_empty() {
            return Ok((vec![], false));
        }

        let mut qb = QueryBuilder::<Sqlite>::new(
            "SELECT DISTINCT ci.id FROM clipboard_fts fts INNER JOIN clipboard_items ci ON ci.id = fts.item_id WHERE clipboard_fts MATCH ",
        );
        qb.push_bind(match_expr);
        qb.push(" AND ci.is_deleted = 0");
        filter_sql::push_common_search_filters(&mut qb, filters, &filter_sql::ALIASED_CI_COLUMNS);
        qb.push(" ORDER BY ci.is_favorite DESC, ci.updated_at DESC, ci.id DESC LIMIT ");
        qb.push_bind(limit);

        let rows: Vec<(String,)> = qb.build_query_as().fetch_all(&self.pool).await?;
        Ok((rows.into_iter().map(|(id,)| id).collect(), true))
    }

    async fn search_fts(
        &self,
        query: &str,
        filters: &SearchFilters,
        limit: i32,
    ) -> Result<(Vec<ClipboardItem>, bool), sqlx::Error> {
        let query_owned = query.to_string();
        let match_expr = tokio::task::spawn_blocking(move || {
            tokenizer::tokenize_for_query(&query_owned)
        })
        .await
        .unwrap_or_default();
        if match_expr.is_empty() {
            return Ok((vec![], false));
        }

        // Two-phase CTE: Phase 1 resolves and sorts top-N IDs via the covering index
        // `idx_items_search_rank` without touching overflow pages; Phase 2 projects
        // truncated preview columns + raw-format existence only for the winning <= limit rows.
        let mut qb = QueryBuilder::<Sqlite>::new(
            "WITH top_ids AS (SELECT DISTINCT ci.id, ci.is_favorite, ci.updated_at FROM clipboard_fts fts INNER JOIN clipboard_items ci ON ci.id = fts.item_id WHERE clipboard_fts MATCH ",
        );
        qb.push_bind(match_expr);
        qb.push(" AND ci.is_deleted = 0");
        filter_sql::push_common_search_filters(&mut qb, filters, &filter_sql::ALIASED_CI_COLUMNS);
        qb.push(" ORDER BY ci.is_favorite DESC, ci.updated_at DESC, ci.id DESC LIMIT ");
        qb.push_bind(limit);
        qb.push(") SELECT ");
        qb.push(search_projection_columns("ci"));
        qb.push(" FROM top_ids t INNER JOIN clipboard_items ci ON ci.id = t.id ORDER BY t.is_favorite DESC, t.updated_at DESC, t.id DESC");

        let items = qb
            .build_query_as::<ClipboardItem>()
            .fetch_all(&self.pool)
            .await?;

        Ok((items, true))
    }

    // ========== Timeline Query ==========

    /// Get items by date range (for timeline mode)
    pub async fn get_items_by_date_range(
        &self,
        start: i64,
        end: i64,
    ) -> Result<Vec<ClipboardItem>, sqlx::Error> {
        let sql = format!(
            "SELECT id, type,
                    CASE
                        WHEN content IS NOT NULL AND LENGTH(content) > {content_limit}
                            THEN SUBSTR(content, 1, {content_limit})
                        ELSE content
                    END as content,
                    '' as original_content, content_hash,
                    image_paths,
                    CASE
                        WHEN ocr_text IS NOT NULL AND LENGTH(ocr_text) > {ocr_limit}
                            THEN SUBSTR(ocr_text, 1, {ocr_limit})
                        ELSE ocr_text
                    END as ocr_text,
                    code_language, NULL as embedding, tags, user_note,
                    metadata, is_pinned, is_favorite, is_deleted,
                    pinned_at, pin_order, favorite_order, workbench_id, created_at, updated_at,
                    EXISTS(SELECT 1 FROM clipboard_raw_formats WHERE item_id = clipboard_items.id) as has_raw_formats,
                    CASE
                        WHEN content IS NOT NULL AND LENGTH(content) > {content_limit}
                            THEN 1 ELSE 0
                    END as content_truncated,
                    CASE
                        WHEN ocr_text IS NOT NULL AND LENGTH(ocr_text) > {ocr_limit}
                            THEN 1 ELSE 0
                    END as ocr_truncated
             FROM clipboard_items WHERE is_deleted = 0
             AND updated_at >= ? AND updated_at < ?
             ORDER BY updated_at ASC, id ASC
             LIMIT 5000",
            content_limit = LIGHT_CONTENT_PREVIEW_CHARS,
            ocr_limit = LIGHT_OCR_PREVIEW_CHARS,
        );

        let items = sqlx::query_as::<_, ClipboardItem>(&sql)
            .bind(start)
            .bind(end)
            .fetch_all(&self.pool)
            .await?;

        Ok(items)
    }

    // ========== Auto Cleanup ==========

    async fn hard_delete_cleanup_rows_in_tx(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        rows: Vec<(String, String, Option<String>, Option<String>)>,
    ) -> Result<(Vec<CleanupTarget>, HashSet<String>), sqlx::Error> {
        if rows.is_empty() {
            return Ok((vec![], HashSet::new()));
        }

        let mut affected_user_tags = HashSet::new();
        let mut deleted_targets = Vec::with_capacity(rows.len());

        for (id, type_, image_paths, tags) in rows {
            // Re-verify protection predicates inside the IMMEDIATE write transaction so a
            // concurrent pin/favorite cannot be hard-deleted by a stale candidate snapshot.
            let res = sqlx::query(
                "DELETE FROM clipboard_items WHERE id = ? AND is_deleted = 0 AND is_pinned = 0 AND is_favorite = 0",
            )
            .bind(&id)
            .execute(&mut **tx)
            .await?;
            if res.rows_affected() == 0 {
                continue;
            }
            Self::delete_fts_entry_in_tx(tx, &id).await?;
            sqlx::query("DELETE FROM clipboard_raw_formats WHERE item_id = ?")
                .bind(&id)
                .execute(&mut **tx)
                .await?;
            sqlx::query("DELETE FROM collector_uploads WHERE item_id = ?")
                .bind(&id)
                .execute(&mut **tx)
                .await?;
            affected_user_tags.extend(parse_user_tags(tags.as_deref()));
            deleted_targets.push(CleanupTarget {
                id,
                type_,
                image_paths,
            });
        }

        Ok((deleted_targets, affected_user_tags))
    }

    /// Find and hard-delete expired items. Returns targets for file cleanup.
    pub async fn cleanup_expired_items(
        &self,
        max_items: u32,
        max_age_days: u32,
    ) -> Result<Vec<CleanupTarget>, sqlx::Error> {
        let age_cutoff = chrono::Utc::now().timestamp() - (max_age_days as i64) * 86400;

        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;

        // Count non-protected items inside the write transaction to prevent TOCTOU races
        let (total_unprotected,): (i64,) = sqlx::query_as(
            "SELECT COUNT(*) FROM clipboard_items WHERE is_deleted = 0 AND is_pinned = 0 AND is_favorite = 0",
        )
        .fetch_one(&mut *tx)
        .await?;

        let excess = if total_unprotected > max_items as i64 {
            total_unprotected - max_items as i64
        } else {
            0
        };

        // Select candidates: aged out OR excess (oldest updated_at first so actively reused items stay safe)
        let rows: Vec<(String, String, Option<String>, Option<String>)> = sqlx::query_as(
            r#"SELECT id, type, image_paths, tags FROM clipboard_items
               WHERE is_deleted = 0 AND is_pinned = 0 AND is_favorite = 0
               AND (updated_at < ? OR id IN (
                   SELECT id FROM clipboard_items
                   WHERE is_deleted = 0 AND is_pinned = 0 AND is_favorite = 0
                   ORDER BY updated_at ASC, id ASC
                   LIMIT ?
               ))
               ORDER BY updated_at ASC, id ASC"#,
        )
        .bind(age_cutoff)
        .bind(excess)
        .fetch_all(&mut *tx)
        .await?;

        let (targets, affected_user_tags) =
            Self::hard_delete_cleanup_rows_in_tx(&mut tx, rows).await?;
        tx.commit().await?;

        if !affected_user_tags.is_empty() {
            self.sync_user_tag_index_for_tags(&affected_user_tags)
                .await?;
        }

        Ok(targets)
    }

    /// Hard-delete recent unprotected items updated after cutoff timestamp.
    pub async fn cleanup_recent_items_since(
        &self,
        cutoff_ts: i64,
    ) -> Result<Vec<CleanupTarget>, sqlx::Error> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;

        let rows: Vec<(String, String, Option<String>, Option<String>)> = sqlx::query_as(
            r#"SELECT id, type, image_paths, tags FROM clipboard_items
               WHERE is_deleted = 0 AND is_pinned = 0 AND is_favorite = 0
               AND updated_at >= ?
               ORDER BY updated_at ASC, id ASC"#,
        )
        .bind(cutoff_ts)
        .fetch_all(&mut *tx)
        .await?;

        let (targets, affected_user_tags) =
            Self::hard_delete_cleanup_rows_in_tx(&mut tx, rows).await?;
        tx.commit().await?;

        if !affected_user_tags.is_empty() {
            self.sync_user_tag_index_for_tags(&affected_user_tags)
                .await?;
        }

        Ok(targets)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::models::WindowMetadata;

    fn test_metadata(app: &str) -> WindowMetadata {
        WindowMetadata {
            source_app: app.to_string(),
            window_title: "Test Window".to_string(),
            source_url: None,
            is_self: false,
        }
    }

    #[tokio::test]
    async fn migrates_searches_isolates_favorite_vs_pinned_and_cleans_up_transactionally() {
        let db_path = std::env::temp_dir().join(format!(
            "qollect_repo_integration_{}.db",
            uuid::Uuid::new_v4()
        ));

        let repo = ClipboardRepository::new(db_path.clone())
            .await
            .expect("repository should initialize and migrate to v10");

        let mut old_plain = ClipboardItem::new_text(
            "过期普通文本 alpha".to_string(),
            test_metadata("Notepad.exe"),
        );
        old_plain.created_at = chrono::Utc::now().timestamp() - 10 * 86400;
        old_plain.updated_at = old_plain.created_at;

        let mut old_favorite = ClipboardItem::new_text(
            "重要收藏文本 剪贴板检索".to_string(),
            test_metadata("Chrome.exe"),
        );
        old_favorite.created_at = chrono::Utc::now().timestamp() - 30 * 86400;
        old_favorite.updated_at = old_favorite.created_at;
        old_favorite.is_favorite = true;

        let mut old_pinned = ClipboardItem::new_text(
            "工作区置顶任务 剪贴板检索".to_string(),
            test_metadata("Code.exe"),
        );
        old_pinned.created_at = chrono::Utc::now().timestamp() - 30 * 86400;
        old_pinned.updated_at = old_pinned.created_at;
        old_pinned.is_pinned = true;
        old_pinned.workbench_id = Some("default".to_string());

        repo.insert(&old_plain).await.unwrap();
        repo.insert(&old_favorite).await.unwrap();
        repo.insert(&old_pinned).await.unwrap();

        // Health stats & integrity check
        let stats = repo.get_health_stats(true).await.unwrap();
        assert!(stats.quick_check_ok);
        assert_eq!(stats.schema_version, ClipboardRepository::CURRENT_SCHEMA_VERSION);
        assert_eq!(stats.total_items, 3);
        assert_eq!(stats.favorite_items, 1);
        assert_eq!(stats.pinned_items, 1);

        // Favorite vs Pinned semantic isolation during search
        let fav_results = repo
            .search(
                "剪贴板检索",
                &SearchFilters {
                    is_favorite: Some(true),
                    ..Default::default()
                },
                20,
            )
            .await
            .unwrap();
        assert_eq!(fav_results.len(), 1);
        assert_eq!(fav_results[0].id, old_favorite.id);

        let pin_results = repo
            .search(
                "剪贴板检索",
                &SearchFilters {
                    is_pinned: Some(true),
                    ..Default::default()
                },
                20,
            )
            .await
            .unwrap();
        assert_eq!(pin_results.len(), 1);
        assert_eq!(pin_results[0].id, old_pinned.id);

        // Cleanup deletes aged unprotected item but preserves favorite & pinned items
        let deleted = repo.cleanup_expired_items(100, 7).await.unwrap();
        assert_eq!(deleted.len(), 1);
        assert_eq!(deleted[0].id, old_plain.id);

        assert!(repo.find_by_id(&old_plain.id).await.unwrap().is_none());
        assert!(repo.find_by_id(&old_favorite.id).await.unwrap().is_some());
        assert!(repo.find_by_id(&old_pinned.id).await.unwrap().is_some());

        // Wildcard & quote safety test: searching literal "100%" or "O'Brien" must not over-match or error
        let mut wildcard_item = ClipboardItem::new_text(
            "discount 100% off for O'Brien_test".to_string(),
            test_metadata("Chrome.exe"),
        );
        wildcard_item.tags = Some(serde_json::json!(["promo_100%"]).to_string());
        let distractor_item = ClipboardItem::new_text(
            "discount 1000 off for OBrienXtest".to_string(),
            test_metadata("Chrome.exe"),
        );
        repo.insert(&wildcard_item).await.unwrap();
        repo.insert(&distractor_item).await.unwrap();

        let tag_hits = repo
            .search(
                "",
                &SearchFilters {
                    tag_filter: Some(vec!["promo_100%".to_string()]),
                    ..Default::default()
                },
                20,
            )
            .await
            .unwrap();
        assert_eq!(tag_hits.len(), 1);
        assert_eq!(tag_hits[0].id, wildcard_item.id);

        // Regression test: update_input_snapshot & update_duplicate_text_content must execute cleanly
        // (previously failed with SQLite "no such column: content_updated").
        repo.update_duplicate_text_content(&wildcard_item.id, "cleaned duplicate content")
            .await
            .expect("update_duplicate_text_content should succeed");
        let after_dup = repo.find_by_id(&wildcard_item.id).await.unwrap().unwrap();
        assert_eq!(after_dup.content.as_deref(), Some("cleaned duplicate content"));

        repo.update_input_snapshot(
            &wildcard_item.id,
            "final IME text",
            &ClipboardItem::calculate_text_hash("final IME text"),
            &serde_json::to_string(&test_metadata("WeChat.exe")).unwrap(),
            chrono::Utc::now().timestamp(),
        )
        .await
        .expect("update_input_snapshot should succeed");
        let after_ime = repo.find_by_id(&wildcard_item.id).await.unwrap().unwrap();
        assert_eq!(after_ime.content.as_deref(), Some("final IME text"));

        // Regression test: update() with content_updated=true recomputes content_hash
        let mut edited = after_ime.clone();
        edited.content = Some("edited unique body".to_string());
        edited.content_updated = true;
        repo.update(&edited).await.unwrap();
        let edited_hash = ClipboardItem::calculate_text_hash("edited unique body");
        let found_by_new_hash = repo.find_by_hash(&edited_hash).await.unwrap();
        assert_eq!(
            found_by_new_hash.as_ref().map(|i| i.id.as_str()),
            Some(wildcard_item.id.as_str())
        );

        // Regression test: update_metadata_only re-indexes FTS for AI & link-preview titles
        let meta_with_title = serde_json::json!({
            "source_app": "Chrome.exe",
            "window_title": "Test",
            "naming": { "title": "QuantumBridgeSearchToken" },
            "link_preview": { "title": "WebPageTitleNeedle", "url": "https://example.com" },
        })
        .to_string();
        repo.update_metadata_only(&wildcard_item.id, &meta_with_title)
            .await
            .unwrap();
        let meta_hits = repo
            .search("QuantumBridgeSearchToken", &SearchFilters::default(), 10)
            .await
            .unwrap();
        assert_eq!(meta_hits.len(), 1);
        assert_eq!(meta_hits[0].id, wildcard_item.id);
        let link_hits = repo
            .search("WebPageTitleNeedle", &SearchFilters::default(), 10)
            .await
            .unwrap();
        assert_eq!(link_hits.len(), 1);
        assert_eq!(link_hits[0].id, wildcard_item.id);

        // Regression test: editing rich-text item must delete stale clipboard_raw_formats
        let rich_item = ClipboardItem::new_text("before edit rich".to_string(), test_metadata("Word.exe"));
        repo.insert(&rich_item).await.unwrap();
        repo.insert_raw_formats(
            &rich_item.id,
            &[(
                "HTML Format".to_string(),
                b"<b>before edit rich</b>".to_vec(),
            )],
        )
        .await
        .unwrap();
        assert!(!repo.get_raw_formats(&rich_item.id).await.unwrap().is_empty());
        let mut rich_edited = rich_item.clone();
        rich_edited.content = Some("after edit plain".to_string());
        rich_edited.content_updated = true;
        repo.update(&rich_edited).await.unwrap();
        assert!(repo.get_raw_formats(&rich_item.id).await.unwrap().is_empty());

        // Regression test: punctuation-bearing FTS queries (foo-bar, v0.7.15, C++) match cleanly
        let punct_item = ClipboardItem::new_text(
            "Release foo-bar v0.7.15 built with C++".to_string(),
            test_metadata("Code.exe"),
        );
        repo.insert(&punct_item).await.unwrap();
        assert!(repo
            .search("foo-bar", &SearchFilters::default(), 10)
            .await
            .unwrap()
            .iter()
            .any(|i| i.id == punct_item.id));
        assert!(repo
            .search("v0.7.15", &SearchFilters::default(), 10)
            .await
            .unwrap()
            .iter()
            .any(|i| i.id == punct_item.id));

        // Regression test: default workbench filter matches both "default" and resolved UUID
        let wb_id = repo.ensure_default_workbench().await.unwrap();
        repo.set_pinned_with_limit(&wildcard_item.id, &wb_id, 1)
            .await
            .unwrap();
        repo.set_pinned_with_limit(&distractor_item.id, &wb_id, 1)
            .await
            .unwrap();
        assert!(!repo.find_by_id(&wildcard_item.id).await.unwrap().unwrap().is_pinned);
        assert!(repo.find_by_id(&distractor_item.id).await.unwrap().unwrap().is_pinned);
        let default_wb_hits_by_alias = repo
            .search(
                "",
                &SearchFilters {
                    is_pinned: Some(true),
                    workbench_id: Some("default".to_string()),
                    ..Default::default()
                },
                20,
            )
            .await
            .unwrap();
        assert!(default_wb_hits_by_alias
            .iter()
            .any(|i| i.id == distractor_item.id));
        let default_wb_hits_by_uuid = repo
            .search(
                "",
                &SearchFilters {
                    is_pinned: Some(true),
                    workbench_id: Some(wb_id.clone()),
                    ..Default::default()
                },
                20,
            )
            .await
            .unwrap();
        assert!(default_wb_hits_by_uuid
            .iter()
            .any(|i| i.id == distractor_item.id));

        // Regression test: FTS v4 indexes tags (including stripped AI: tags), search_ids returns
        // lightweight IDs only, and superseded search_generation cancels cleanly.
        let mut tagged_item = ClipboardItem::new_text(
            "plain body without tag word".to_string(),
            test_metadata("Chrome.exe"),
        );
        tagged_item.tags = Some(serde_json::json!(["SprintAlpha", "AI:性能分析"]).to_string());
        tagged_item.is_favorite = true;
        repo.insert(&tagged_item).await.unwrap();

        let tag_keyword_hits = repo
            .search("SprintAlpha", &SearchFilters::default(), 10)
            .await
            .unwrap();
        assert!(tag_keyword_hits.iter().any(|i| i.id == tagged_item.id));

        let ai_tag_keyword_hits = repo
            .search("性能分析", &SearchFilters::default(), 10)
            .await
            .unwrap();
        assert!(ai_tag_keyword_hits.iter().any(|i| i.id == tagged_item.id));

        let fav_ids = repo
            .search_ids(
                "SprintAlpha",
                &SearchFilters {
                    is_favorite: Some(true),
                    ..Default::default()
                },
                50,
                None,
            )
            .await
            .unwrap();
        assert_eq!(fav_ids, vec![tagged_item.id.clone()]);

        let gen_counter = AtomicU64::new(5);
        let cancelled = repo
            .search_with_generation("SprintAlpha", &SearchFilters::default(), 10, Some((&gen_counter, 4)))
            .await
            .unwrap();
        assert!(cancelled.is_empty());

        // Regression test: FTS indexes metadata.translation.text so translated text is searchable.
        let mut translated_item = ClipboardItem::new_text(
            "Good morning everyone".to_string(),
            test_metadata("Slack.exe"),
        );
        translated_item.metadata = Some(
            serde_json::json!({
                "source_app": "Slack.exe",
                "translation": {
                    "text": "大家早上好测试词"
                }
            })
            .to_string(),
        );
        repo.insert(&translated_item).await.unwrap();
        let translation_hits = repo
            .search("大家早上好测试词", &SearchFilters::default(), 10)
            .await
            .unwrap();
        assert!(translation_hits.iter().any(|i| i.id == translated_item.id));

        // Regression test: cleanup_expired_items uses updated_at, so an old item re-copied
        // recently (old created_at, fresh updated_at) survives retention cleanup.
        let now_ts = chrono::Utc::now().timestamp();
        let mut recopied_item = ClipboardItem::new_text(
            "recopied survivor item".to_string(),
            test_metadata("Notes.exe"),
        );
        recopied_item.created_at = now_ts - 60 * 86400;
        recopied_item.updated_at = now_ts - 60;
        repo.insert(&recopied_item).await.unwrap();

        let mut stale_item = ClipboardItem::new_text(
            "truly stale item".to_string(),
            test_metadata("Notes.exe"),
        );
        stale_item.created_at = now_ts - 60 * 86400;
        stale_item.updated_at = now_ts - 60 * 86400;
        repo.insert(&stale_item).await.unwrap();

        let cleaned = repo.cleanup_expired_items(50000, 7).await.unwrap();
        assert!(cleaned.iter().any(|t| t.id == stale_item.id));
        assert!(!cleaned.iter().any(|t| t.id == recopied_item.id));
        assert!(repo.find_by_id(&recopied_item.id).await.unwrap().is_some());
        assert!(repo.find_by_id(&stale_item.id).await.unwrap().is_none());

        // Clean shutdown checkpoints WAL and closes pool
        repo.close().await;

        let _ = std::fs::remove_file(&db_path);
        let mut wal = db_path.as_os_str().to_os_string();
        wal.push("-wal");
        let _ = std::fs::remove_file(PathBuf::from(wal));
        let mut shm = db_path.as_os_str().to_os_string();
        shm.push("-shm");
        let _ = std::fs::remove_file(PathBuf::from(shm));
    }

    #[test]
    fn pre_migration_backup_retains_latest_two_snapshots() {
        let dir = std::env::temp_dir().join(format!(
            "qollect_backup_prune_{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("qollect.db");
        std::fs::write(&db_path, b"sqlite-dummy-payload-bytes").unwrap();

        backup_database_before_migration(&db_path, 7, 2).unwrap();
        backup_database_before_migration(&db_path, 8, 2).unwrap();
        backup_database_before_migration(&db_path, 9, 2).unwrap();

        assert!(!dir.join("qollect.db.pre-v7.bak").exists());
        assert!(dir.join("qollect.db.pre-v8.bak").exists());
        assert!(dir.join("qollect.db.pre-v9.bak").exists());

        let _ = std::fs::remove_dir_all(&dir);
    }
}

