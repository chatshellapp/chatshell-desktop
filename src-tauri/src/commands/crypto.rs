use crate::crypto;

/// Check if the OS keychain is available for secure storage.
///
/// Returns false if:
/// - User denied keychain access
/// - No keychain service available (e.g., headless Linux without Secret Service)
///
/// When false, API keys are stored with an ephemeral key and will need to be
/// re-entered after app restart.
#[tauri::command]
pub fn is_keychain_available() -> bool {
    crypto::is_keychain_available()
}
