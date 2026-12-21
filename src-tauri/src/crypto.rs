use anyhow::Result;
use base64::{Engine as _, engine::general_purpose};
use std::sync::OnceLock;

use chatshell_agent_core::store::keys;

use crate::keychain;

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
    //
    // The same fixed key serves every other test-keychain process (UI test
    // seeder, UI-automation app runs): it never touches the OS keychain, so
    // no authorization dialog blocks an unattended run, and a seed database
    // written by one process still decrypts in the app launched after it.
    if keychain::is_test_keychain() {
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

/// Desktop's master-key slots: the login Keychain, plus the iCloud
/// synchronizable item on macOS.
struct KeychainSlots;

impl chatshell_agent_core::crypto::MasterKeyStorage for KeychainSlots {
    fn sync_item(&self) -> Option<String> {
        read_synchronizable_item()
    }
    fn local_key(&self) -> Result<Option<String>> {
        keychain::get_secret(MASTER_KEY_NAME)
    }
    fn write_local_key(&self, b64: &str) -> Result<()> {
        keychain::set_secret(MASTER_KEY_NAME, b64)
    }
    fn previous_key(&self) -> Result<Option<String>> {
        keychain::get_secret(PREVIOUS_MASTER_KEY_NAME)
    }
    fn write_previous_key(&self, b64: &str) -> Result<()> {
        keychain::set_secret(PREVIOUS_MASTER_KEY_NAME, b64)
    }
}

/// The current key and the previous-generation fallback, settled by core
/// (adopt the transport item, keep the local key, or mint). A previous key
/// may survive from an earlier launch whose repair pass did not complete;
/// it is loaded for decrypt fallback so repair can retry.
fn init_encryption_key_inner() -> Result<([u8; 32], Option<[u8; 32]>)> {
    use chatshell_agent_core::crypto::{decode_master_key, settle_master_key};
    let settled = settle_master_key(&KeychainSlots, true)?
        .ok_or_else(|| anyhow::anyhow!("master key absent"))?;
    let _ = PUBLISH_MASTER_KEY.set(settled.publish);
    let previous = settled
        .previous_b64
        .as_deref()
        .map(decode_master_key)
        .transpose()?;
    Ok((decode_master_key(&settled.current_b64)?, previous))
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
