use anyhow::Result;
use base64::{Engine as _, engine::general_purpose};
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

use chatshell_agent_core::store::keys;

use crate::keychain;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeneratedKeyPair {
    pub public_key: String,
    pub private_key: String,
}

/// Generate a new keypair for sync functionality
pub fn generate_keypair() -> Result<GeneratedKeyPair> {
    let public_key = chatshell_agent_core::crypto::generate_master_key();
    let private_key = chatshell_agent_core::crypto::generate_master_key();

    Ok(GeneratedKeyPair {
        public_key: general_purpose::STANDARD.encode(public_key),
        private_key: general_purpose::STANDARD.encode(private_key),
    })
}

/// Export keypair to JSON string
pub fn export_keypair(public_key: &str, private_key: &str) -> Result<String> {
    let keypair = GeneratedKeyPair {
        public_key: public_key.to_string(),
        private_key: private_key.to_string(),
    };
    Ok(serde_json::to_string(&keypair)?)
}

/// Import keypair from JSON string
pub fn import_keypair(json: &str) -> Result<GeneratedKeyPair> {
    Ok(serde_json::from_str(json)?)
}

const MASTER_KEY_NAME: &str = "master_encryption_key";
/// Device-local slot holding the key this device used before the last
/// adoption, kept only until the repair pass re-encrypts every ciphertext
/// row under the adopted key.
const PREVIOUS_MASTER_KEY_NAME: &str = "master_encryption_key_previous";

/// Whether this launch MUST (re)publish the resolved key into the
/// synchronizable transport item: true after a Mint (fresh ecosystem key)
/// or a KeepCurrent with the transport item absent (retry the mint-time
/// write that may have failed). False after an adoption (the item already
/// carries the value) or a KeepCurrent with the item present — writing in
/// those states would clobber the ecosystem key with the local one
/// whenever the item read transiently fails.
static PUBLISH_MASTER_KEY: OnceLock<bool> = OnceLock::new();

/// Initialize the encryption key at app startup.
///
/// Resolution order (policy shared with iOS via `chatshell-agent-core`):
/// the iCloud-synchronizable item is the ecosystem authority — any device
/// that can read it adopts it (healing fresh installs and reinstalls);
/// otherwise the device-local key stands; otherwise one is minted. When
/// the item replaces a different local key, the old key is demoted to
/// [`PREVIOUS_MASTER_KEY_NAME`] so previously encrypted rows still open
/// until the repair pass re-encrypts them.
///
/// If keychain access is denied entirely, falls back to an ephemeral
/// in-memory key; API keys will need to be re-entered after app restart.
pub fn init_encryption_key() {
    // Unit tests run on parallel threads and every `Database::new` lands
    // here. The test keychain is a non-persistent mock, so resolving would
    // mint a fresh random key and replace the one a concurrent test just
    // encrypted with (observed as a load-sensitive decrypt failure in the
    // MCP OAuth refresh tests). Keep whatever key is cached, or install a
    // fixed one; tests that need specific keys use `set_keys_for_tests`.
    if cfg!(test) {
        if !keys::is_installed() {
            keys::install([0x5a; 32], None, true);
        }
        return;
    }

    match init_encryption_key_inner() {
        Ok((current, previous)) => keys::install(current, previous, true),
        Err(e) => {
            tracing::warn!(
                "⚠️ [crypto] Keychain unavailable, API keys will not be persisted securely: {}",
                e
            );
            // A temporary in-memory key: secrets work for this run only.
            keys::install(
                chatshell_agent_core::crypto::generate_master_key(),
                None,
                false,
            );
        }
    }
}

/// The current key and the previous-generation fallback, from the keychain.
fn init_encryption_key_inner() -> Result<([u8; 32], Option<[u8; 32]>)> {
    let sync_item = read_synchronizable_item();
    let local = keychain::get_secret(MASTER_KEY_NAME)?;

    use chatshell_agent_core::crypto::MasterKeyResolution as R;
    let current: [u8; 32];
    match chatshell_agent_core::crypto::resolve_master_key(sync_item.as_deref(), local.as_deref()) {
        R::KeepCurrent => {
            // Local stands. When the transport item is missing (dev
            // blocker, offline), keep republishing it at startup so the
            // ecosystem converges on this key; when the item is present
            // and equal, a write-back is a pure no-op — skip it so a
            // transiently failing read can never clobber the item.
            let publish = sync_item.is_none();
            let _ = PUBLISH_MASTER_KEY.set(publish);
            current = decode_key(local.as_deref())?;
        }
        R::AdoptSync { demote_current } => {
            let adopted = decode_key(sync_item.as_deref())?;
            if demote_current && let Some(old) = local {
                tracing::info!(
                    "🔐 [crypto] Adopting ecosystem master key from iCloud Keychain; \
                     previous local key kept as decrypt fallback"
                );
                keychain::set_secret(PREVIOUS_MASTER_KEY_NAME, &old)?;
            } else {
                tracing::info!("🔐 [crypto] Adopting ecosystem master key from iCloud Keychain");
            }
            keychain::set_secret(MASTER_KEY_NAME, sync_item.as_deref().unwrap_or_default())?;
            current = adopted;
            // The transport item already carries the adopted value; a
            // write-back adds nothing and races concurrent peer changes.
            let _ = PUBLISH_MASTER_KEY.set(false);
        }
        R::Mint => {
            let key = chatshell_agent_core::crypto::generate_master_key();
            let key_b64 = general_ppurpose_encode(&key);
            keychain::set_secret(MASTER_KEY_NAME, &key_b64)?;
            current = key;
            let _ = PUBLISH_MASTER_KEY.set(true);
            tracing::info!("🔐 [crypto] Minted new master encryption key");
        }
    }

    // A previous key may survive from an earlier launch whose repair pass
    // did not complete; load it for decrypt fallback so repair can retry.
    let previous = match keychain::get_secret(PREVIOUS_MASTER_KEY_NAME)? {
        Some(prev) => Some(decode_key(Some(&prev))?),
        None => None,
    };
    Ok((current, previous))
}

fn decode_key(b64: Option<&str>) -> Result<[u8; 32]> {
    let b64 = b64.ok_or_else(|| anyhow::anyhow!("master key absent"))?;
    let bytes = general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| anyhow::anyhow!("Failed to decode encryption key: {}", e))?;
    if bytes.len() != 32 {
        return Err(anyhow::anyhow!("Invalid encryption key length"));
    }
    let mut key = [0u8; 32];
    key.copy_from_slice(&bytes);
    Ok(key)
}

fn general_ppurpose_encode(key: &[u8; 32]) -> String {
    general_purpose::STANDARD.encode(key)
}

/// The synchronizable item value, or None when it is absent or unreadable
/// (macOS dev builds without the keychain-access-groups entitlement, no
/// iCloud Keychain, offline first run).
#[cfg(target_os = "macos")]
fn read_synchronizable_item() -> Option<String> {
    match crate::sync_keychain::get_synchronizable_master_key() {
        Ok(value) => value,
        Err(err) => {
            tracing::debug!("🔐 [crypto] sync keychain item unreadable: {err:#}");
            None
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn read_synchronizable_item() -> Option<String> {
    None
}

pub use chatshell_agent_core::store::keys::{
    decrypt, decrypt_current_only, encrypt, has_previous_key, is_keychain_available,
};
#[cfg(test)]
pub(crate) use chatshell_agent_core::store::keys::{keys_test_guard, set_keys_for_tests};

/// Whether this launch must (re)publish the resolved master key into the
/// synchronizable transport item — set by [`init_encryption_key`]. Callers
/// MUST NOT write the item when this is false: the ecosystem key would be
/// overwritten with the local one.
pub fn should_publish_master_key() -> bool {
    PUBLISH_MASTER_KEY.get().copied().unwrap_or(false)
}

/// Get the base64-encoded master encryption key for export to peer devices.
pub fn get_master_key_b64() -> Result<String> {
    Ok(general_purpose::STANDARD.encode(keys::current()?))
}

/// Drop the previous-key fallback (called after the repair pass succeeds).
pub fn clear_previous_key() {
    keys::clear_previous_key();
    let _ = keychain::delete_secret(PREVIOUS_MASTER_KEY_NAME);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_keypair_generation() {
        let keypair = generate_keypair().unwrap();
        assert!(!keypair.public_key.is_empty());
        assert!(!keypair.private_key.is_empty());
    }

    #[test]
    fn test_keypair_export_import() {
        let keypair = generate_keypair().unwrap();
        let json = export_keypair(&keypair.public_key, &keypair.private_key).unwrap();
        let imported = import_keypair(&json).unwrap();
        assert_eq!(keypair.public_key, imported.public_key);
        assert_eq!(keypair.private_key, imported.private_key);
    }
}
