mod assistants;
mod attachments;
pub mod compactions;
mod contexts;
mod conversation_settings;
mod conversations;
mod fetch_results;
mod key_repair;
mod messages;
mod model_parameter_presets;
mod models;
mod prompt_history;
mod prompts;
mod providers;
mod schema;
mod search_results;
mod seed;
mod settings;
pub mod skills;
pub mod soft_delete;
mod steps;
pub mod system_ids;
pub mod tools;
mod translation_history;
mod users;

use anyhow::Result;
use sqlx::sqlite::{
    SqliteConnectOptions, SqliteJournalMode, SqlitePool, SqlitePoolOptions, SqliteSynchronous,
};
use std::path::{Path, PathBuf};
use std::sync::Arc;

#[derive(Clone)]
pub struct Database {
    /// The canonical database. Published whole (`VACUUM INTO`) as the sync
    /// snapshot, so everything in it travels to other devices.
    pool: Arc<SqlitePool>,
    /// Device-local database for data that must never leave this device
    /// (input and translation history). A separate file, so it is never part
    /// of the snapshot.
    local_pool: Arc<SqlitePool>,
}

/// Path of the device-local database that accompanies `db_path`:
/// `data.db` -> `data.local.db`, in the same directory.
pub fn local_db_path(db_path: &Path) -> PathBuf {
    let stem = db_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("data");
    db_path.with_file_name(format!("{stem}.local.db"))
}

/// Open a database pool in WAL mode. sqlx leaves SQLite's default
/// rollback journal unless asked, and in that mode a write waits for every
/// in-progress read on the other connections: a message insert waited over
/// a second behind the sidebar's queries. With WAL, reads and one write run
/// together. Sync publishes with `VACUUM INTO`, which folds the WAL in.
async fn open_pool(path: &str) -> Result<SqlitePool> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        // Durable across app crashes; the standard pairing with WAL
        .synchronous(SqliteSynchronous::Normal)
        .busy_timeout(std::time::Duration::from_secs(5));
    Ok(SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await?)
}

impl Database {
    pub async fn new(db_path: &str) -> Result<Self> {
        let local_path = local_db_path(Path::new(db_path));
        let local_path = local_path
            .to_str()
            .ok_or_else(|| anyhow::anyhow!("invalid local database path"))?;

        let db = Database {
            pool: Arc::new(open_pool(db_path).await?),
            local_pool: Arc::new(open_pool(local_path).await?),
        };

        schema::init_schema(&db.pool).await?;
        schema::init_local_schema(&db.local_pool).await?;

        // Initialize encryption key for API key storage (stored in OS keychain)
        // This gracefully falls back to an ephemeral key if keychain access is denied
        crate::crypto::init_encryption_key();

        // Ensure default parameter presets exist
        db.ensure_default_presets().await?;
        // Move input history out of the synced database (v0.8.3-v0.9.2
        // layout). Best-effort: a failure leaves the legacy table for the
        // next launch and must not block startup.
        if let Err(e) = db.migrate_legacy_prompt_history().await {
            tracing::warn!("Failed to migrate legacy input history: {e:#}");
        }
        // Backfill global input history from existing user messages once
        db.ensure_prompt_history_seeded().await?;

        // Ensure builtin tools exist (web_search, web_fetch)
        db.ensure_builtin_tools().await?;

        Ok(db)
    }

    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    pub fn local_pool(&self) -> &SqlitePool {
        &self.local_pool
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn databases_open_in_wal_so_a_read_does_not_hold_up_a_write() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::new(dir.path().join("data.db").to_str().unwrap())
            .await
            .unwrap();
        for pool in [db.pool(), db.local_pool()] {
            let (mode,): (String,) = sqlx::query_as("PRAGMA journal_mode")
                .fetch_one(pool)
                .await
                .unwrap();
            assert_eq!(mode, "wal");
        }

        // A read transaction left open on one connection (rollback mode
        // made writers wait for it until the busy timeout)
        let mut reader = db.pool().begin().await.unwrap();
        let _: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM conversations")
            .fetch_one(&mut *reader)
            .await
            .unwrap();
        let started = std::time::Instant::now();
        sqlx::query(
            "INSERT INTO settings (key, value, updated_at) VALUES ('wal-test', 'x', 'now')",
        )
        .execute(db.pool())
        .await
        .unwrap();
        assert!(
            started.elapsed() < std::time::Duration::from_millis(500),
            "the write waited {:?}",
            started.elapsed()
        );
        reader.rollback().await.unwrap();
    }

    #[test]
    fn local_db_sits_next_to_the_canonical_db() {
        assert_eq!(
            local_db_path(Path::new("/app/data.db")),
            PathBuf::from("/app/data.local.db")
        );
        assert_eq!(
            local_db_path(Path::new("/tmp/t.sqlite")),
            PathBuf::from("/tmp/t.local.db")
        );
    }
}
