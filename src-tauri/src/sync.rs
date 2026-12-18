//! Desktop snapshot-sync glue (Phase 3a/3b + ADR 04 enablement).
//!
//! The engine and the pass body live in `chatshell-agent-core` (`sync`,
//! `sync_pass`), shared with iOS and Android; this module adds the sync
//! target per platform (macOS iCloud container, or a user-chosen sync
//! folder on Windows and Linux), the frontend events, desktop's skill blobs
//! and post-pass housekeeping, and re-exports the engine for the app state.

use std::path::PathBuf;
use std::sync::Arc;

use crate::blob_sync;
use crate::sync_crypto_state;
use chatshell_agent_core::sync_pass::{KeyNeed, PassHooks, PassMode, PassStatus, SyncPass};
use tauri::Manager as _;

pub use chatshell_agent_core::sync::{SyncEngine, SyncOutcome};
use chatshell_agent_core::sync_crypto::SyncCrypto;

/// Interval between background sync passes (pull + throttled flush).
/// Idle passes are near-free: the engine's dirty detection skips the
/// snapshot publish unless the app pool wrote since the last one.
pub const SYNC_TICK_INTERVAL: std::time::Duration = std::time::Duration::from_secs(5 * 60);

/// Shared engine slot (absent while sync is disabled or the content key is
/// not yet available).
pub type SyncEngineHandle = Arc<std::sync::Mutex<Option<SyncEngine>>>;

/// Everything the sync wiring needs to (re)construct engines.
#[derive(Clone)]
pub struct SyncWiring {
    pub app_data_dir: PathBuf,
    pub db_path: PathBuf,
    /// App-private staging directory for decrypted snapshots (never the
    /// OS temp dir — ADR 04 §1).
    pub cache_dir: PathBuf,
}

/// How this device reaches the shared snapshot. The engine only reads and
/// writes files in a local directory; the provider decides which directory
/// and who moves it between devices.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncProvider {
    /// macOS: the app's iCloud Drive container (shared with iOS).
    Icloud,
    /// Windows and Linux: a user-chosen folder kept in sync by a
    /// third-party client (Dropbox, OneDrive, Google Drive, Syncthing,
    /// Nextcloud, a network share).
    Folder,
}

impl SyncProvider {
    /// Provider of this build's platform.
    pub const fn current() -> Self {
        if cfg!(target_os = "macos") {
            Self::Icloud
        } else {
            Self::Folder
        }
    }
}

/// Name of the ChatShell data folder created inside the folder the user
/// picks, so the snapshot and blob store never spill into the root of a
/// Dropbox or OneDrive.
pub const SYNC_FOLDER_NAME: &str = "ChatShell Sync";

/// Resolve the directory the engine should use for a folder the user
/// picked. Picking the ChatShell data folder itself (for example on a
/// second device, after the first one created it) uses it as is; picking
/// any other folder nests [`SYNC_FOLDER_NAME`] inside it.
pub fn sync_dir_for_picked_folder(picked: &std::path::Path) -> PathBuf {
    let is_data_folder = picked.file_name().is_some_and(|n| n == SYNC_FOLDER_NAME)
        || sync_crypto_state::artifact_path(picked).is_file();
    if is_data_folder {
        picked.to_path_buf()
    } else {
        picked.join(SYNC_FOLDER_NAME)
    }
}

/// Validate a picked folder and create the ChatShell data folder inside
/// it. Fails when the folder is missing or not writable, so the user gets
/// the error at selection time instead of on the first sync pass.
pub fn prepare_sync_folder(picked: &std::path::Path) -> anyhow::Result<PathBuf> {
    use anyhow::Context as _;
    if !picked.is_absolute() {
        anyhow::bail!("The sync folder must be an absolute path");
    }
    if !picked.is_dir() {
        anyhow::bail!("Folder not found: {}", picked.display());
    }
    let dir = sync_dir_for_picked_folder(picked);
    std::fs::create_dir_all(&dir).with_context(|| format!("create {}", dir.display()))?;
    let probe = dir.join(format!(".chatshell-write-probe-{}", std::process::id()));
    std::fs::write(&probe, b"probe")
        .with_context(|| format!("The folder is not writable: {}", dir.display()))?;
    let _ = std::fs::remove_file(&probe);
    Ok(dir)
}

/// Resolve the current sync target for this platform's provider: the
/// iCloud container when provisioned (macOS), or the user's sync folder
/// when chosen and reachable (Windows, Linux — an unmounted drive reads as
/// unavailable, never as an empty group). Debug builds on macOS fall back
/// to a local staging dir so publish/sync_now stay exercisable without an
/// iCloud account; release builds are structurally off without a target
/// (ADR 04 §7).
pub fn resolve_sync_target(app_data_dir: &std::path::Path) -> Option<(PathBuf, &'static str)> {
    match SyncProvider::current() {
        SyncProvider::Icloud => resolve_icloud_target(app_data_dir),
        SyncProvider::Folder => {
            let settings = sync_crypto_state::load_settings(app_data_dir);
            resolve_folder_target(settings.folder_path.as_deref())
        }
    }
}

fn resolve_folder_target(folder: Option<&std::path::Path>) -> Option<(PathBuf, &'static str)> {
    let dir = folder?;
    dir.is_dir().then(|| (dir.to_path_buf(), "sync folder"))
}

fn resolve_icloud_target(app_data_dir: &std::path::Path) -> Option<(PathBuf, &'static str)> {
    if let Some(dir) = detect_icloud_container() {
        return Some((dir, "iCloud container"));
    }
    #[cfg(debug_assertions)]
    {
        let staging = app_data_dir.join("sync-staging");
        std::fs::create_dir_all(&staging).ok()?;
        #[allow(unreachable_code)]
        return Some((staging, "local staging dir (debug)"));
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = app_data_dir;
        None
    }
}

impl SyncWiring {
    /// The wiring for this app's directories.
    pub fn from_app(app: &tauri::AppHandle) -> anyhow::Result<Self> {
        let app_data_dir = app.path().app_data_dir()?;
        let db_path = app_data_dir.join("data.db");
        let cache_dir = app.path().app_cache_dir()?.join("sync-stage");
        std::fs::create_dir_all(&cache_dir)?;
        Ok(Self {
            app_data_dir,
            db_path,
            cache_dir,
        })
    }

    /// Core's shared pass driver over `slot`.
    pub fn pass(&self, slot: &SyncEngineHandle) -> SyncPass {
        SyncPass::with_slot(
            sync_crypto_state::content_keys(&self.app_data_dir),
            self.db_path.clone(),
            self.cache_dir.clone(),
            Arc::clone(slot),
        )
    }

    /// Install an encrypting engine built from `crypto` into the shared
    /// slot, replacing any stale engine.
    pub fn install_engine(
        &self,
        slot: &SyncEngineHandle,
        cloud_dir: PathBuf,
        crypto: SyncCrypto,
    ) -> anyhow::Result<()> {
        self.pass(slot).install(&cloud_dir, crypto)
    }

    /// Drop the engine without touching device state (used when the key
    /// material is missing: the ladder owns the recovery).
    pub fn drop_engine(&self, slot: &SyncEngineHandle) {
        self.pass(slot).drop_engine();
    }

    /// Try to (re)construct the engine when enabled but absent, running the
    /// graded content-key ladder (ADR 04 §3 rule 2). Emits `sync-locked`
    /// when the passphrase rung is reached; silent otherwise — Keychain
    /// propagation delay is normal, and the tick's cadence is the backoff.
    pub fn ensure_engine(&self, app: &tauri::AppHandle, slot: &SyncEngineHandle) {
        let pass = self.pass(slot);
        if !pass.keys().records().enabled {
            return;
        }
        let Some((cloud_dir, reason)) = resolve_sync_target(&self.app_data_dir) else {
            match SyncProvider::current() {
                SyncProvider::Icloud => {
                    tracing::info!("Snapshot sync waiting for the iCloud container")
                }
                SyncProvider::Folder => {
                    tracing::info!("Snapshot sync waiting for the sync folder to become reachable")
                }
            }
            return;
        };
        let had_engine = pass.has_engine();
        match pass.ensure_engine(&cloud_dir) {
            Ok(()) if !had_engine => tracing::info!("Snapshot sync enabled ({reason})"),
            Ok(()) => {}
            Err(status) => report_stop(app, &status),
        }
    }
}

/// Tell the frontend why a pass stopped short of syncing.
fn report_stop(app: &tauri::AppHandle, status: &PassStatus) {
    use tauri::Emitter;
    match status {
        PassStatus::NeedKey {
            need: KeyNeed::Passphrase,
            ..
        }
        | PassStatus::KeyRejected => {
            if let Err(err) = app.emit("sync-locked", ()) {
                tracing::warn!("Failed to emit sync-locked: {err}");
            }
        }
        PassStatus::Failed(message) => {
            if let Err(err) = app.emit("sync-error", message) {
                tracing::warn!("Failed to emit sync-error: {err}");
            }
        }
        PassStatus::Deferred(message) => {
            tracing::info!("Sync pass deferred: {message}");
        }
        // Onboarding owns a missing group; nothing to say while disabled.
        PassStatus::NeedKey { .. } | PassStatus::Disabled | PassStatus::Synced(_) => {}
    }
}

/// Run [`SyncWiring::ensure_engine`] on the blocking pool and log a
/// failed (panicking) run instead of dropping the error. The ladder does
/// blocking I/O — Keychain reads plus the iCloud artifact header, whose
/// first read can trigger a dataless-file download — so it must never
/// block the main thread or an async worker.
pub async fn ensure_engine_off_worker(
    wiring: &SyncWiring,
    app: &tauri::AppHandle,
    slot: &SyncEngineHandle,
) {
    let wiring = wiring.clone();
    let app = app.clone();
    let slot = Arc::clone(slot);
    if let Err(err) =
        tauri::async_runtime::spawn_blocking(move || wiring.ensure_engine(&app, &slot)).await
    {
        tracing::warn!("Sync engine ladder failed: {err}");
    }
}

/// Run one sync pass through core's shared driver (`SyncPass::run`):
/// ladder, engine, blobs before snapshots, pull/merge/flush (`manual`
/// bypasses the publish throttle so user-triggered passes ship
/// same-session writes now), key-cache refresh, search-index reconcile, and
/// failure classification. Desktop adds its skill blobs, the events the
/// frontend listens to, and the post-pass housekeeping (iCloud transfer
/// state, skill reconcile, daily blob GC).
///
/// Returns the engine outcome; `None` when the pass did not sync (disabled,
/// locked, or deferred), which is not an error.
pub async fn run_sync_pass(
    engine: SyncEngineHandle,
    db: crate::db::Database,
    app: tauri::AppHandle,
    manual: bool,
) -> anyhow::Result<Option<SyncOutcome>> {
    let mode = if manual {
        PassMode::Manual
    } else {
        PassMode::Auto
    };
    match run_pass(&engine, &db, &app, mode).await? {
        PassStatus::Synced(outcome) => {
            after_synced_pass(&engine, &db, &app, &outcome).await;
            Ok(Some(outcome))
        }
        PassStatus::Failed(message) => Err(anyhow::anyhow!(message)),
        _ => Ok(None),
    }
}

/// One pass of `mode`, with the stop reported to the frontend.
async fn run_pass(
    engine: &SyncEngineHandle,
    db: &crate::db::Database,
    app: &tauri::AppHandle,
    mode: PassMode,
) -> anyhow::Result<PassStatus> {
    let wiring = SyncWiring::from_app(app)?;
    let pass = wiring.pass(engine);
    // The engine's own dir keeps a running engine syncing while the target
    // is momentarily unresolvable (container lookup, a slow mount).
    let cloud_dir = resolve_sync_target(&wiring.app_data_dir)
        .map(|(dir, _)| dir)
        .or_else(|| pass.blob_access().map(|(dir, _)| dir));
    let Some(cloud_dir) = cloud_dir else {
        return Ok(PassStatus::Disabled);
    };
    let attachments = crate::storage::get_attachments_dir(app).ok();
    let hooks = DesktopHooks { db, app };
    let status = pass
        .run(db, &cloud_dir, attachments.as_deref(), mode, &hooks)
        .await;
    report_stop(app, &status);
    Ok(status)
}

/// Desktop's skill folders ship as blobs alongside the attachments.
struct DesktopHooks<'a> {
    db: &'a crate::db::Database,
    app: &'a tauri::AppHandle,
}

impl PassHooks for DesktopHooks<'_> {
    fn before_publish<'a>(
        &'a self,
        cloud_dir: &'a std::path::Path,
        key: &'a [u8; chatshell_agent_core::sync_crypto::CK_LEN],
    ) -> futures::future::BoxFuture<'a, ()> {
        Box::pin(async move {
            match crate::skills::SkillRoots::from_app(self.app) {
                Ok(roots) => {
                    if let Err(err) =
                        blob_sync::ensure_skill_blobs_uploaded(self.db, cloud_dir, &roots, key)
                            .await
                    {
                        tracing::warn!("Skill blob upload before sync failed: {err:#}");
                    }
                }
                Err(err) => tracing::warn!("Skill roots unavailable: {err}"),
            }
        })
    }
}

/// Desktop housekeeping after a pass that synced.
async fn after_synced_pass(
    engine: &SyncEngineHandle,
    db: &crate::db::Database,
    app: &tauri::AppHandle,
    outcome: &SyncOutcome,
) {
    use tauri::Emitter;
    if outcome.rows_merged > 0 {
        if let Err(err) = app.emit("sync-merged", outcome.rows_merged) {
            tracing::warn!("Failed to emit sync-merged event: {err}");
        }
    } else if outcome.action == "flushed" {
        tracing::info!("Sync flushed pending local writes");
    }

    let cloud_dir = engine
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().map(|e| e.cloud_dir().to_path_buf()));
    if let Some(dir) = cloud_dir.as_deref() {
        let issue = crate::icloud_transfer::snapshot_transfer_issue(dir);
        crate::icloud_transfer::log_transfer_change(&issue);
    }

    if outcome.rows_merged > 0 || SKILLS_PENDING_FETCH.load(std::sync::atomic::Ordering::Relaxed) {
        reconcile_skills_after_pass(app).await;
    }

    // Opportunistic blob GC, at most once a day per process. Only after a
    // pass that shipped something - an idle up-to-date tick has no new
    // information about orphans anyway.
    if (outcome.republished || outcome.rows_merged > 0)
        && let Some(dir) = cloud_dir
    {
        let last = LAST_BLOB_GC.load(std::sync::atomic::Ordering::Relaxed);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let elapsed = now.saturating_sub(last);
        if elapsed > 24 * 60 * 60
            && LAST_BLOB_GC
                .compare_exchange(
                    last,
                    now,
                    std::sync::atomic::Ordering::Relaxed,
                    std::sync::atomic::Ordering::Relaxed,
                )
                .is_ok()
            && let Err(err) = blob_sync::gc_orphan_blobs(db, &dir, blob_sync::GC_GRACE_SECS).await
        {
            tracing::warn!("Blob GC failed: {err:#}");
        }
    }
}

/// Unix seconds of the last opportunistic blob GC (process-local throttle).
static LAST_BLOB_GC: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);

/// Default iCloud container directory for this app
/// (`iCloud.app.chatshell` per the entitlements inventory), if it exists.
/// Desktop never creates it: the iOS side provisions the container.
pub fn detect_icloud_container() -> Option<std::path::PathBuf> {
    let home = std::env::var_os("HOME")?;
    let path = std::path::PathBuf::from(home)
        .join("Library")
        .join("Mobile Documents")
        .join("iCloud~app~chatshell");
    path.is_dir().then_some(path)
}

/// Container dir and content key of the installed engine, when sync is on
/// and decryptable (what blob fetches need).
pub fn blob_access(
    engine: &SyncEngineHandle,
) -> Option<(PathBuf, [u8; chatshell_agent_core::sync_crypto::CK_LEN])> {
    let guard = engine.lock().ok()?;
    let engine = guard.as_ref()?;
    Some((
        engine.cloud_dir().to_path_buf(),
        *engine.crypto()?.current_key(),
    ))
}

/// Set while some synced skill could not be materialized yet (its blobs had
/// not landed in the container): later passes retry even without new rows.
static SKILLS_PENDING_FETCH: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// After a pass: reconcile ChatShell's own skills with what peers synced
/// (fetch new or edited skills, trash ones deleted elsewhere).
async fn reconcile_skills_after_pass(app: &tauri::AppHandle) {
    use tauri::Emitter;
    let Some(state) = app.try_state::<crate::commands::AppState>() else {
        return;
    };
    match crate::commands::run_skill_reconcile(&state, app).await {
        Ok(report) => {
            SKILLS_PENDING_FETCH.store(
                report.pending_fetch > 0,
                std::sync::atomic::Ordering::Relaxed,
            );
            if report.pending_fetch > 0 {
                tracing::info!(
                    "{} synced skill(s) waiting for their files",
                    report.pending_fetch
                );
            }
            if report.changed
                && let Err(err) = app.emit("skills-changed", ())
            {
                tracing::warn!("Failed to emit skills-changed: {err}");
            }
        }
        Err(err) => tracing::warn!("Skill reconcile after sync failed: {err}"),
    }
}

/// Manual escape hatch behind the `force_sync_publish` command: publish
/// unconditionally WITH a version bump (see the engine's `force_publish`),
/// through the same driver, so blobs ship first and failures land in the
/// same latch and events.
pub async fn run_forced_publish(
    engine: SyncEngineHandle,
    db: crate::db::Database,
    app: tauri::AppHandle,
) -> anyhow::Result<()> {
    match run_pass(&engine, &db, &app, PassMode::Force).await? {
        PassStatus::Synced(_) => {
            tracing::info!("Sync force-published the local state");
            Ok(())
        }
        PassStatus::Failed(message) => Err(anyhow::anyhow!(message)),
        PassStatus::KeyRejected
        | PassStatus::NeedKey {
            need: KeyNeed::Passphrase,
            ..
        } => Err(anyhow::anyhow!(
            "Sync is locked: enter the sync passphrase first"
        )),
        _ => Ok(()),
    }
}

/// Terminal flush for the join/unlock paths: publish this device's state
/// without the pass flow, on a blocking thread — `VACUUM INTO` plus file
/// IO must not run on an async worker (audit 2026-08-28, low).
pub async fn terminal_publish(engine: SyncEngineHandle) {
    let result = tauri::async_runtime::spawn_blocking(move || {
        let Ok(mut guard) = engine.lock() else {
            return Ok(());
        };
        match guard.as_mut() {
            Some(engine) => engine.publish(),
            None => Ok(()),
        }
    })
    .await;
    match result {
        Ok(Ok(())) => {}
        Ok(Err(err)) => tracing::warn!("Terminal sync publish failed: {err:#}"),
        Err(err) => tracing::warn!("Terminal sync publish task failed: {err}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chatshell_agent_core::sync::{
        META_SYNC_VERSION, SNAPSHOT_FILE, compressed_snapshot_name, encrypted_snapshot_name,
        get_meta,
    };
    use chatshell_agent_core::sync_crypto::ArgonParams;
    use std::path::{Path, PathBuf};

    /// Build a production-schema database (through the app's own schema code)
    /// at `path`, with a conversation row.
    async fn make_db(path: &Path, _tag: &str, title: &str) -> crate::db::Database {
        let db = crate::db::Database::new(path.to_str().unwrap())
            .await
            .expect("db init");
        db.create_conversation(crate::models::CreateConversationRequest {
            id: None,
            title: title.to_string(),
        })
        .await
        .expect("conversation");
        db
    }

    fn unique_tag() -> u128 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    }

    fn cloud_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "chatshell-sync-test-{}-{}-{}",
            tag,
            std::process::id(),
            unique_tag()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Remove a database file plus any WAL side files left by a pool that
    /// never closed cleanly (stale -wal resurrects old meta rows).
    fn remove_db(path: &Path) {
        let _ = std::fs::remove_file(path);
        let _ = std::fs::remove_file(path.with_extension("db-wal"));
        let _ = std::fs::remove_file(path.with_extension("db-shm"));
        let _ = std::fs::remove_file(format!("{}-wal", path.display()));
        let _ = std::fs::remove_file(format!("{}-shm", path.display()));
    }

    #[tokio::test]
    async fn two_devices_converge_through_cloud_snapshot() {
        let tag = unique_tag();
        let base = std::env::temp_dir().join(format!("sync-a-{}", tag));
        let b_path = std::env::temp_dir().join(format!("sync-b-{}", tag));
        remove_db(&base);
        remove_db(&b_path);
        let a_db = make_db(&base, "a", "from A").await;

        let cloud = cloud_dir("converge");
        let staging_a = std::env::temp_dir().join(format!("sync-stage-a-{tag}"));
        let mut a = SyncEngine::new(&base, cloud.clone(), staging_a, None).unwrap();

        // Device A publishes its initial state.
        let out = a.sync_now().unwrap();
        assert_eq!(out.action, "published-initial");

        // Device B (second database file) pulls A's rows and republishes.
        let b_db = make_db(&b_path, "c2", "from B").await;
        let staging_b = std::env::temp_dir().join(format!("sync-stage-b-{tag}"));
        let mut b = SyncEngine::new(&b_path, cloud.clone(), staging_b, None).unwrap();
        let out_b = b.sync_now().unwrap();
        assert!(out_b.rows_merged > 0, "B must pull A's rows: {out_b:?}");
        assert!(out_b.republished, "B republishes the merged state");

        // A pulls B's rows and republishes under a fresh version id.
        let out_a2 = a.sync_now().unwrap();
        assert!(out_a2.rows_merged > 0, "A must pull B's rows: {out_a2:?}");

        // B's next pass finds nothing new: content already equals A's
        // snapshot, so B adopts A's version id (converged, no republish).
        let out_b2 = b.sync_now().unwrap();
        assert_eq!(out_b2.action, "converged", "{out_b2:?}");
        assert!(!out_b2.republished, "{out_b2:?}");

        // Version ids converged; further passes are no-ops on both sides.
        let a_version = get_meta(a.connection(), META_SYNC_VERSION)
            .unwrap()
            .unwrap();
        let b_version = get_meta(b.connection(), META_SYNC_VERSION)
            .unwrap()
            .unwrap();
        assert_eq!(a_version, b_version, "version ids must converge");
        assert_eq!(a.sync_now().unwrap().action, "up-to-date");
        assert_eq!(b.sync_now().unwrap().action, "up-to-date");

        // Both databases hold both conversations.
        for db in [&a_db, &b_db] {
            let convs = db.list_conversations().await.unwrap();
            let titles: Vec<&str> = convs.iter().map(|c| c.title.as_str()).collect();
            assert!(titles.contains(&"from A"), "{titles:?}");
            assert!(titles.contains(&"from B"), "{titles:?}");
        }

        drop(a);
        drop(b);
        drop(a_db);
        drop(b_db);
        remove_db(&base);
        remove_db(&b_path);
        let _ = std::fs::remove_dir_all(&cloud);
    }

    #[tokio::test]
    async fn publish_without_changes_keeps_version_id() {
        let path = std::env::temp_dir().join(format!("sync-p-{}", unique_tag()));
        remove_db(&path);
        let _db = make_db(&path, "c1", "t").await;
        let cloud = cloud_dir("publish");
        let staging = std::env::temp_dir().join(format!("sync-stage-p-{}", unique_tag()));
        let mut engine = SyncEngine::new(&path, cloud.clone(), staging, None).unwrap();
        engine.publish().unwrap();
        let v1 = get_meta(engine.connection(), META_SYNC_VERSION)
            .unwrap()
            .unwrap();
        engine.publish().unwrap();
        let v2 = get_meta(engine.connection(), META_SYNC_VERSION)
            .unwrap()
            .unwrap();
        assert_eq!(v1, v2, "republish without writes keeps the id");

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir_all(&cloud);
    }

    #[tokio::test]
    async fn dirty_detection_sees_pool_writes() {
        let path = std::env::temp_dir().join(format!("sync-d-{}", unique_tag()));
        remove_db(&path);
        let db = make_db(&path, "c1", "t").await;
        let cloud = cloud_dir("dirty");
        let staging = std::env::temp_dir().join(format!("sync-stage-d-{}", unique_tag()));
        let mut engine = SyncEngine::new(&path, cloud.clone(), staging, None).unwrap();
        engine.publish().unwrap();
        let v1 = get_meta(engine.connection(), META_SYNC_VERSION)
            .unwrap()
            .unwrap();

        // Write through the sqlx pool (another connection) -> dirty.
        db.create_conversation(crate::models::CreateConversationRequest {
            id: None,
            title: "second".to_string(),
        })
        .await
        .unwrap();

        engine.publish().unwrap();
        let v2 = get_meta(engine.connection(), META_SYNC_VERSION)
            .unwrap()
            .unwrap();
        assert_ne!(v1, v2, "pool writes must bump the version id");

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir_all(&cloud);
    }

    #[test]
    fn container_detection_absent() {
        // Not asserting presence (machine-dependent): the detector must
        // simply not panic and return None when missing.
        let result = detect_icloud_container();
        assert!(result.is_none() || result.unwrap().is_dir());
    }

    #[test]
    fn folder_target_requires_a_reachable_folder() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(resolve_folder_target(None), None, "no folder chosen yet");
        let missing = tmp.path().join("unmounted");
        assert_eq!(
            resolve_folder_target(Some(&missing)),
            None,
            "an unreachable folder must read as unavailable, never as an empty group"
        );
        assert_eq!(
            resolve_folder_target(Some(tmp.path())),
            Some((tmp.path().to_path_buf(), "sync folder"))
        );
    }

    #[test]
    fn picked_folder_nests_the_data_folder_unless_it_is_one() {
        let tmp = tempfile::tempdir().unwrap();
        // A generic folder (e.g. the Dropbox root) gets the data folder.
        assert_eq!(
            sync_dir_for_picked_folder(tmp.path()),
            tmp.path().join(SYNC_FOLDER_NAME)
        );
        // Picking the data folder itself uses it as is.
        let data = tmp.path().join(SYNC_FOLDER_NAME);
        assert_eq!(sync_dir_for_picked_folder(&data), data);
        // A renamed folder that already holds a group is used as is too.
        let renamed = tmp.path().join("chat-sync");
        std::fs::create_dir_all(&renamed).unwrap();
        std::fs::write(sync_crypto_state::artifact_path(&renamed), b"x").unwrap();
        assert_eq!(sync_dir_for_picked_folder(&renamed), renamed);
    }

    #[test]
    fn prepare_sync_folder_creates_the_data_folder_and_rejects_bad_input() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = prepare_sync_folder(tmp.path()).unwrap();
        assert_eq!(dir, tmp.path().join(SYNC_FOLDER_NAME));
        assert!(dir.is_dir());
        assert_eq!(
            std::fs::read_dir(&dir).unwrap().count(),
            0,
            "the write probe must not be left behind"
        );
        assert!(prepare_sync_folder(&tmp.path().join("missing")).is_err());
        assert!(prepare_sync_folder(std::path::Path::new("relative/dir")).is_err());
    }

    #[test]
    fn resolve_sync_target_follows_the_platform_provider() {
        let tmp = tempfile::tempdir().unwrap();
        if SyncProvider::current() == SyncProvider::Folder {
            assert_eq!(resolve_sync_target(tmp.path()), None, "no folder chosen");
            let folder = prepare_sync_folder(tmp.path()).unwrap();
            let settings = sync_crypto_state::SyncSettings {
                folder_path: Some(folder.clone()),
                ..Default::default()
            };
            sync_crypto_state::save_settings(tmp.path(), &settings).unwrap();
            assert_eq!(
                resolve_sync_target(tmp.path()),
                Some((folder, "sync folder"))
            );
            return;
        }
        let target = resolve_sync_target(tmp.path());
        if let Some(container) = detect_icloud_container() {
            assert_eq!(target, Some((container, "iCloud container")));
        } else if cfg!(debug_assertions) {
            let (dir, label) = target.expect("debug builds resolve the local staging fallback");
            assert_eq!(dir, tmp.path().join("sync-staging"));
            assert_eq!(label, "local staging dir (debug)");
            assert!(dir.is_dir(), "the staging dir must be created eagerly");
        } else {
            assert_eq!(
                target, None,
                "release builds stay off without the container"
            );
        }
    }

    #[tokio::test]
    async fn install_engine_populates_and_replaces_the_slot() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("data.db");
        let _db = make_db(&db_path, "c1", "t").await;
        let cloud = tmp.path().join("cloud-a");
        let cloud_b = tmp.path().join("cloud-b");
        std::fs::create_dir_all(&cloud).unwrap();
        std::fs::create_dir_all(&cloud_b).unwrap();
        let wiring = SyncWiring {
            app_data_dir: tmp.path().to_path_buf(),
            db_path: db_path.clone(),
            cache_dir: tmp.path().join("cache"),
        };
        let slot: SyncEngineHandle = Arc::new(std::sync::Mutex::new(None));
        assert!(slot.lock().unwrap().is_none());

        let crypto =
            SyncCrypto::bootstrap_with_params("unit-test-passphrase", ArgonParams::test()).unwrap();
        wiring.install_engine(&slot, cloud.clone(), crypto).unwrap();
        {
            let guard = slot.lock().unwrap();
            let engine = guard.as_ref().expect("engine installed");
            assert_eq!(engine.cloud_dir(), cloud);
            assert_eq!(engine.cache_dir(), tmp.path().join("cache"));
            assert!(engine.crypto().is_some(), "engine keeps the crypto state");
        }

        // Installing again replaces the stale engine instead of stacking.
        let crypto =
            SyncCrypto::bootstrap_with_params("unit-test-passphrase", ArgonParams::test()).unwrap();
        wiring
            .install_engine(&slot, cloud_b.clone(), crypto)
            .unwrap();
        assert_eq!(slot.lock().unwrap().as_ref().unwrap().cloud_dir(), cloud_b);

        wiring.drop_engine(&slot);
        assert!(slot.lock().unwrap().is_none());
        // Dropping an empty slot must not panic either.
        wiring.drop_engine(&slot);
    }

    #[tokio::test]
    async fn terminal_publish_is_a_noop_without_an_engine() {
        let slot: SyncEngineHandle = Arc::new(std::sync::Mutex::new(None));
        terminal_publish(Arc::clone(&slot)).await;
        assert!(slot.lock().unwrap().is_none());
    }

    #[tokio::test]
    async fn terminal_publish_ships_the_installed_engine_state() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("data.db");
        let _db = make_db(&db_path, "c1", "t").await;
        let cloud = tmp.path().join("cloud");
        std::fs::create_dir_all(&cloud).unwrap();
        let wiring = SyncWiring {
            app_data_dir: tmp.path().to_path_buf(),
            db_path,
            cache_dir: tmp.path().join("cache"),
        };
        let slot: SyncEngineHandle = Arc::new(std::sync::Mutex::new(None));
        let crypto =
            SyncCrypto::bootstrap_with_params("unit-test-passphrase", ArgonParams::test()).unwrap();
        wiring.install_engine(&slot, cloud.clone(), crypto).unwrap();

        terminal_publish(Arc::clone(&slot)).await;

        let snapshot_root = cloud.join(SNAPSHOT_FILE);
        assert!(
            encrypted_snapshot_name(&snapshot_root).exists(),
            "terminal publish must ship the encrypted artifact"
        );
        assert!(
            !compressed_snapshot_name(&snapshot_root).exists(),
            "an engine with crypto must not leave plaintext artifacts"
        );
        assert!(
            slot.lock().unwrap().as_ref().is_some(),
            "terminal publish must not drop the engine"
        );
    }

    #[tokio::test]
    async fn force_publish_bumps_the_version_even_without_writes() {
        let path = std::env::temp_dir().join(format!("sync-f-{}", unique_tag()));
        remove_db(&path);
        let _db = make_db(&path, "c1", "t").await;
        let cloud = cloud_dir("force");
        let staging = std::env::temp_dir().join(format!("sync-stage-f-{}", unique_tag()));
        let mut engine = SyncEngine::new(&path, cloud.clone(), staging.clone(), None).unwrap();
        engine.publish().unwrap();
        let v1 = get_meta(engine.connection(), META_SYNC_VERSION)
            .unwrap()
            .unwrap();

        engine.force_publish().unwrap();
        let v2 = get_meta(engine.connection(), META_SYNC_VERSION)
            .unwrap()
            .unwrap();
        assert_ne!(v1, v2, "a forced publish bumps the version id");

        engine.force_publish().unwrap();
        let v3 = get_meta(engine.connection(), META_SYNC_VERSION)
            .unwrap()
            .unwrap();
        assert_ne!(v2, v3, "each forced publish bumps again");

        drop(engine);
        drop(_db);
        remove_db(&path);
        let _ = std::fs::remove_dir_all(&cloud);
        let _ = std::fs::remove_dir_all(&staging);
    }

    #[tokio::test]
    async fn manual_pass_ships_same_session_pool_writes() {
        let path = std::env::temp_dir().join(format!("sync-m-{}", unique_tag()));
        remove_db(&path);
        let db = make_db(&path, "c1", "first").await;
        let cloud = cloud_dir("manual");
        let staging = std::env::temp_dir().join(format!("sync-stage-m-{}", unique_tag()));
        let mut engine = SyncEngine::new(&path, cloud.clone(), staging.clone(), None).unwrap();
        engine.publish().unwrap();
        let v1 = get_meta(engine.connection(), META_SYNC_VERSION)
            .unwrap()
            .unwrap();

        // Same-session write through the app pool (a second connection).
        db.create_conversation(crate::models::CreateConversationRequest {
            id: None,
            title: "second".to_string(),
        })
        .await
        .unwrap();

        // A manual pass bypasses the flush throttle: the write ships now.
        let out = engine.sync_now_manual().unwrap();
        assert_eq!(out.action, "flushed", "{out:?}");
        assert_eq!(out.rows_merged, 0);
        assert!(out.republished, "{out:?}");
        let v2 = get_meta(engine.connection(), META_SYNC_VERSION)
            .unwrap()
            .unwrap();
        assert_ne!(v1, v2, "shipping the write bumps the version id");

        drop(engine);
        drop(db);
        remove_db(&path);
        let _ = std::fs::remove_dir_all(&cloud);
        let _ = std::fs::remove_dir_all(&staging);
    }
}

#[cfg(test)]
mod live_tests {
    use super::*;

    /// Live round-trip against the REAL desktop database and the REAL iCloud
    /// container path. Opt-in only (touches user data + creates the Mac-side
    /// container folder): `cargo test --lib sync::live_tests -- --ignored`.
    #[test]
    #[ignore = "touches the real database and container path"]
    fn live_container_roundtrip() {
        let db_path = std::env::var_os("HOME")
            .map(|h| {
                std::path::PathBuf::from(h)
                    .join("Library/Application Support/app.chatshell.desktop/data.db")
            })
            .expect("HOME");
        if !db_path.exists() {
            panic!("real desktop database not found at {}", db_path.display());
        }
        let container = std::env::var_os("HOME")
            .map(|h| {
                std::path::PathBuf::from(h).join("Library/Mobile Documents/iCloud~app~chatshell")
            })
            .unwrap();
        // Validation run: the Mac-side folder may legitimately not exist yet
        // (iOS provisions it). For this live test we create it - iCloud's
        // bird daemon reconciles it into the container once an entitled app
        // has run on any device.
        std::fs::create_dir_all(&container).expect("create container dir");

        let mut engine = SyncEngine::new(&db_path, container.clone(), std::env::temp_dir(), None)
            .expect("engine");
        engine.publish().expect("publish real data");
        let snapshot = container.join(chatshell_agent_core::sync::SNAPSHOT_FILE);
        assert!(snapshot.exists(), "snapshot published");
        let size = std::fs::metadata(&snapshot).unwrap().len();
        println!("published snapshot: {} bytes", size);
        assert!(size > 0, "snapshot must be non-empty (real database)");

        // A second pass must be a no-op (idempotent against our own output).
        let out = engine.sync_now().expect("sync_now");
        assert_eq!(out.action, "up-to-date", "{out:?}");
        println!("second pass: {:?}", out);
    }
}
