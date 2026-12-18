//! Desktop storage for the content-key (CK) lifecycle (ADR 04 §3, §7).
//!
//! The lifecycle itself (ladder, bootstrap, join, unlock budget, latch,
//! disable) is core's [`ContentKeys`], shared with iOS and Android; this
//! module supplies where desktop keeps its records (a JSON file in the app
//! data dir) and, on macOS, the synchronizable Keychain item.
//!
//! Enablement is device-local (a JSON record in the app data dir, never a
//! synced table): silent-on is rejected — enabling includes consent, the
//! passphrase bootstrap, and recovery education, and cloud artifacts consume
//! the user's storage quota (iCloud Drive, or the provider behind the sync
//! folder on Windows and Linux).

use std::path::{Path, PathBuf};

use std::sync::Arc;

use anyhow::{Context, Result};
use chatshell_agent_core::sync_crypto::SyncCryptoError;
use chatshell_agent_core::sync_keys::{ContentKeys, SyncKeyHost, SyncRecords};
use serde::{Deserialize, Serialize};

pub use chatshell_agent_core::sync_keys::artifact_path;

/// Device-local enablement record. Lives in the app data dir; never synced.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct SyncSettings {
    pub enabled: bool,
    pub onboarded: bool,
    /// Times the user declined the onboarding card. ADR 04 §7: declined is
    /// treated as off; asked once more at next launch; afterwards a
    /// settings item only.
    pub declined_count: u32,
    /// Ladder state: the artifact failed to unwrap under every held key
    /// (sync group reset elsewhere), so acquisition re-enters at the
    /// passphrase rung — never an error loop.
    pub needs_unlock: bool,
    /// Last failed sync pass (auto or manual), surfaced in Settings as the
    /// trigger for the escape hatches (Sync now / Force publish /
    /// passphrase unlock). Cleared by the next successful pass.
    pub last_pass_error: Option<String>,
    /// Wrong-passphrase unlock attempts inside the current window (ADR 04
    /// §3 rule 3 — local rate limiting; Argon2id is the cost, this is the
    /// bound). Reset by a successful unlock or an expired window.
    pub unlock_attempts: u32,
    /// Unix seconds of the first attempt in the current window (0 = none).
    pub unlock_window_start: i64,
    /// Sync folder chosen by the user on platforms without iCloud Drive
    /// (Windows, Linux): a directory kept in sync by a third-party client
    /// (Dropbox, OneDrive, Google Drive, Syncthing, Nextcloud, a network
    /// share). Already resolved to the ChatShell data folder inside it.
    pub folder_path: Option<PathBuf>,
}

const SETTINGS_FILE: &str = "sync-settings.json";
const CHAIN_CACHE: &str = "sync-ck-chain.bin";

pub fn settings_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(SETTINGS_FILE)
}

pub fn load_settings(app_data_dir: &Path) -> SyncSettings {
    std::fs::read(settings_path(app_data_dir))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn save_settings(app_data_dir: &Path, settings: &SyncSettings) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(settings).context("serialize sync settings")?;
    std::fs::write(settings_path(app_data_dir), bytes)
        .with_context(|| format!("write {}", settings_path(app_data_dir).display()))
}

pub fn chain_cache_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(CHAIN_CACHE)
}

impl SyncSettings {
    fn records(&self) -> SyncRecords {
        SyncRecords {
            enabled: self.enabled,
            onboarded: self.onboarded,
            declined_count: self.declined_count,
            needs_unlock: self.needs_unlock,
            last_pass_error: self.last_pass_error.clone(),
            unlock_attempts: self.unlock_attempts,
            unlock_window_start: self.unlock_window_start,
        }
    }

    fn apply(&mut self, records: &SyncRecords) {
        self.enabled = records.enabled;
        self.onboarded = records.onboarded;
        self.declined_count = records.declined_count;
        self.needs_unlock = records.needs_unlock;
        self.last_pass_error = records.last_pass_error.clone();
        self.unlock_attempts = records.unlock_attempts;
        self.unlock_window_start = records.unlock_window_start;
    }
}

/// Desktop storage: the settings file (whose `folder_path` stays desktop's
/// own) and the macOS synchronizable Keychain item.
struct DesktopKeyHost {
    app_data_dir: PathBuf,
}

impl SyncKeyHost for DesktopKeyHost {
    fn load_records(&self) -> SyncRecords {
        load_settings(&self.app_data_dir).records()
    }

    fn save_records(&self, records: &SyncRecords) {
        let mut settings = load_settings(&self.app_data_dir);
        settings.apply(records);
        if let Err(err) = save_settings(&self.app_data_dir, &settings) {
            tracing::warn!("Failed to save the sync settings: {err:#}");
        }
    }

    // Tests never touch the login Keychain.
    #[cfg(all(target_os = "macos", not(test)))]
    fn keychain_item(&self) -> Option<String> {
        crate::sync_keychain::get_synchronizable_content_key()
    }

    #[cfg(all(target_os = "macos", not(test)))]
    fn write_keychain_item(&self, value: &str) {
        if let Err(err) = crate::sync_keychain::set_synchronizable_content_key(value) {
            tracing::warn!("Failed to store the synchronizable content key: {err:?}");
        }
    }

    #[cfg(all(target_os = "macos", not(test)))]
    fn delete_keychain_item(&self) {
        if let Err(err) = crate::sync_keychain::delete_synchronizable_content_key() {
            tracing::warn!("Failed to delete the synchronizable content key: {err:?}");
        }
    }
}

/// The shared content-key lifecycle over desktop storage.
pub fn content_keys(app_data_dir: &Path) -> ContentKeys {
    ContentKeys::new(
        Arc::new(DesktopKeyHost {
            app_data_dir: app_data_dir.to_path_buf(),
        }),
        chain_cache_path(app_data_dir),
    )
}

/// Whether an error from the engine means "key material missing or wrong"
/// (re-enter the ladder at the passphrase rung) rather than a plain I/O
/// failure.
pub fn is_key_material_error(err: &anyhow::Error) -> bool {
    matches!(
        err.downcast_ref::<SyncCryptoError>(),
        Some(SyncCryptoError::Auth)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_round_trip_and_keep_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("Dropbox").join("ChatShell");
        save_settings(
            dir.path(),
            &SyncSettings {
                folder_path: Some(folder.clone()),
                ..Default::default()
            },
        )
        .unwrap();
        let keys = content_keys(dir.path());
        keys.update(|r| {
            r.enabled = true;
            r.declined_count = 2;
            r.last_pass_error = Some("boom".into());
        });
        let settings = load_settings(dir.path());
        assert!(settings.enabled);
        assert_eq!(settings.declined_count, 2);
        assert_eq!(settings.last_pass_error.as_deref(), Some("boom"));
        assert_eq!(settings.folder_path, Some(folder));
        assert_eq!(keys.records().declined_count, 2);
    }

    #[test]
    fn bootstrap_caches_the_chain_in_the_app_data_dir() {
        let dir = tempfile::tempdir().unwrap();
        let keys = content_keys(dir.path());
        keys.bootstrap("desktop host passphrase").unwrap();
        assert!(chain_cache_path(dir.path()).is_file());
        let settings = load_settings(dir.path());
        assert!(settings.enabled && settings.onboarded);
    }

    #[test]
    fn key_material_error_classification() {
        let auth_err: anyhow::Error = SyncCryptoError::Auth.into();
        assert!(is_key_material_error(&auth_err));
        let corrupt_err: anyhow::Error = SyncCryptoError::Corrupt("legacy".into()).into();
        assert!(!is_key_material_error(&corrupt_err));
        let io_err: anyhow::Error = std::io::Error::other("boom").into();
        assert!(!is_key_material_error(&io_err));
    }
}
