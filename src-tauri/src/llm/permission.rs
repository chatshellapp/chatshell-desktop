//! Desktop wiring of the shared approval gate
//! ([`chatshell_agent_core::gate`]): the device-local stores the gate reads
//! (remembered grants, bash environment, auto-review decision log) and the
//! sandbox backend on this machine. Prompts reach the frontend as Tauri
//! events through the gate's emitter; the `resolve_permission` command
//! answers them through the shared [`ApprovalRegistry`].

pub use chatshell_agent_core::gate::*;

use chatshell_agent_core::cli_rules::RuleStore;
use chatshell_agent_core::permission_store::PersistentGrantStore;
use chatshell_agent_core::shell_env::BashEnvStore;
use std::sync::OnceLock;

/// The device's remembered-grant store, set once at startup (the app data
/// directory is only known inside Tauri's setup hook).
static PERSISTENT_GRANTS: OnceLock<PersistentGrantStore> = OnceLock::new();

/// The device's bash environment settings (passthrough variables).
static BASH_ENV: OnceLock<BashEnvStore> = OnceLock::new();

/// The device's saved rules for shell commands (network, write, deny).
static CLI_RULES: OnceLock<RuleStore> = OnceLock::new();

/// Point the device-local stores (remembered grants, bash environment,
/// auto-review decision log) at files in the app data directory. Called
/// once from setup; later calls are ignored. None of these files is part
/// of the synced database.
pub fn init_device_stores(app_data_dir: &std::path::Path) {
    let _ = PERSISTENT_GRANTS.set(PersistentGrantStore::new(
        app_data_dir.join(chatshell_agent_core::permission_store::STORE_FILE_NAME),
    ));
    let _ = BASH_ENV.set(BashEnvStore::new(
        app_data_dir.join(chatshell_agent_core::shell_env::CONFIG_FILE_NAME),
    ));
    let _ = CLI_RULES.set(RuleStore::new(
        app_data_dir.join(chatshell_agent_core::cli_rules::STORE_FILE_NAME),
    ));
    super::auto_review::init_decision_log(app_data_dir);
}

/// The device's saved-rule store, if initialized.
pub fn cli_rule_store() -> Option<&'static RuleStore> {
    CLI_RULES.get()
}

/// The device's bash environment store, if initialized.
pub fn bash_env_store() -> Option<&'static BashEnvStore> {
    BASH_ENV.get()
}

/// The device's remembered-grant store, if initialized.
pub fn persistent_grants() -> Option<&'static PersistentGrantStore> {
    PERSISTENT_GRANTS.get()
}

/// The sandbox backend on this machine: Seatbelt or bubblewrap on macOS
/// and Linux; on Windows MXC, when the PSEC probe passes, with this
/// executable as its helper (ADR 11 Decision 1, PS-4).
pub fn sandbox_backend() -> Option<chatshell_agent_core::sandbox::SandboxBackend> {
    #[cfg(windows)]
    {
        if !chatshell_mxc::is_available() {
            return None;
        }
        std::env::current_exe()
            .ok()
            .map(|helper| chatshell_agent_core::sandbox::SandboxBackend::Mxc { helper })
    }
    #[cfg(not(windows))]
    {
        chatshell_agent_core::sandbox::detect_backend()
    }
}
