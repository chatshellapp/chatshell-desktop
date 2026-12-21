//! The provider catalog and provider sign-in, both owned by the shared core.
//!
//! The provider picker reads its templates from the core table every
//! platform shares, through `src/types/generated/providerCatalog.ts`, which
//! `cargo test` writes from that table (as ts-rs writes the types).
//! ChatGPT and GitHub Copilot are used by signing in: the core runs the
//! OAuth flow and keeps the tokens in the OS keychain through
//! [`KeychainVault`]; the frontend opens the page each prompt names.

use std::sync::Mutex;

use chatshell_agent_core::provider_auth::{self, CredentialVault, SignInMethod};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;
use ts_rs::TS;

/// Provider sign-ins in the OS keychain, beside the app's other secrets.
struct KeychainVault;

impl CredentialVault for KeychainVault {
    fn load(&self, key: &str) -> Result<Option<String>, String> {
        crate::keychain::get_secret(key).map_err(|error| error.to_string())
    }
    fn save(&self, key: &str, value: &str) -> Result<(), String> {
        crate::keychain::set_secret(key, value).map_err(|error| error.to_string())
    }
    fn delete(&self, key: &str) -> Result<(), String> {
        crate::keychain::delete_secret(key).map_err(|error| error.to_string())
    }
}

/// Keep provider sign-ins in the OS keychain. Called once at startup.
pub fn register_credential_vault() {
    provider_auth::set_credential_vault(std::sync::Arc::new(KeychainVault));
}

/// Event the frontend receives while a sign-in waits for the user.
pub const SIGN_IN_PROMPT_EVENT: &str = "provider-sign-in-prompt";

/// What the user must do to finish a sign-in: open `url`, and for the
/// device-code flow enter `user_code` there.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct ProviderSignInPrompt {
    pub provider_type: String,
    pub url: String,
    #[ts(optional)]
    pub user_code: Option<String>,
}

/// The sign-in in progress, so a second one or a cancel can stop it.
static ACTIVE_SIGN_IN: Mutex<Option<CancellationToken>> = Mutex::new(None);

/// Sign in to `provider_type` (`chatgpt`, `copilot`). Emits
/// [`SIGN_IN_PROMPT_EVENT`] with the page to open; resolves once the
/// sign-in is stored. A sign-in already waiting is cancelled.
#[tauri::command]
pub async fn sign_in_provider(app: AppHandle, provider_type: String) -> Result<(), String> {
    let cancel = CancellationToken::new();
    if let Some(previous) = ACTIVE_SIGN_IN
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .replace(cancel.clone())
    {
        previous.cancel();
    }
    let prompt_type = provider_type.clone();
    let sign_in = provider_auth::sign_in(&provider_type, SignInMethod::Browser, move |prompt| {
        let _ = app.emit(
            SIGN_IN_PROMPT_EVENT,
            ProviderSignInPrompt {
                provider_type: prompt_type.clone(),
                url: prompt.url,
                user_code: prompt.user_code,
            },
        );
    });
    let result = tokio::select! {
        result = sign_in => result.map_err(|error| error.to_string()),
        () = cancel.cancelled() => Err("Sign-in was cancelled".to_string()),
    };
    tracing::info!(
        "🔐 [providers] {provider_type} sign-in {}",
        if result.is_ok() {
            "completed"
        } else {
            "ended without a sign-in"
        }
    );
    result
}

/// Stop the sign-in waiting for the user, if any.
#[tauri::command]
pub fn cancel_provider_sign_in() {
    if let Some(active) = ACTIVE_SIGN_IN
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .take()
    {
        active.cancel();
    }
}

/// Sign out of `provider_type`, deleting its stored sign-in.
#[tauri::command]
pub async fn sign_out_provider(provider_type: String) -> Result<(), String> {
    provider_auth::sign_out(&provider_type)
        .await
        .map_err(|error| error.to_string())
}

/// Whether a sign-in to `provider_type` is stored on this device.
#[tauri::command]
pub fn provider_sign_in_status(provider_type: String) -> Result<bool, String> {
    provider_auth::is_signed_in(&provider_type).map_err(|error| error.to_string())
}

/// The frontend's provider catalog module, from the core table.
#[cfg(test)]
fn provider_catalog_ts() -> String {
    use chatshell_agent_core::provider_catalog::{Credential, PROVIDERS};
    let templates = serde_json::to_string_pretty(&chatshell_agent_core::builtin_providers())
        .expect("templates serialize");
    let custom = serde_json::to_string_pretty(&chatshell_agent_core::custom_provider())
        .expect("the sentinel serializes");
    let mut traits = serde_json::Map::new();
    for route in PROVIDERS {
        traits.insert(
            route.id.to_string(),
            serde_json::json!({
                "keyRequired": route.credential == Credential::ApiKey,
                "signIn": route.sign_in(),
                "supportsModelFetch": route.supports_model_listing(),
                "baseUrlRequired": route.base_url_required(),
                "defaultApiStyle": route.default_api_style,
                "logo": route.logo,
            }),
        );
    }
    let traits = serde_json::to_string_pretty(&traits).expect("traits serialize");
    format!(
        "// Generated from the shared core provider table\n\
         // (chatshell_agent_core::provider_catalog) by `cargo test` in src-tauri.\n\
         // Do not edit this file manually.\n\n\
         import type {{ BuiltinProvider }} from './BuiltinProvider'\n\n\
         export interface ProviderTraits {{\n  keyRequired: boolean\n  signIn: boolean\n  \
         supportsModelFetch: boolean\n  baseUrlRequired: boolean\n  \
         defaultApiStyle: string | null\n  logo: string | null\n}}\n\n\
         /** Built-in provider templates, in picker order. */\n\
         export const BUILTIN_PROVIDER_TEMPLATES: BuiltinProvider[] = {templates}\n\n\
         /** The sentinel row for creating a custom endpoint. */\n\
         export const CUSTOM_PROVIDER_TEMPLATE: BuiltinProvider = {custom}\n\n\
         /** What every stored provider type needs, built-in or custom. */\n\
         export const PROVIDER_TRAITS: Record<string, ProviderTraits> = {traits}\n"
    )
}

/// The frontend's model icon module: the core's ordered rules, and the
/// cases every platform's matcher must agree on.
#[cfg(test)]
fn model_logos_ts() -> String {
    use chatshell_agent_core::model_logo::{MODEL_LOGO_CASES, MODEL_LOGO_RULES};
    let rules: Vec<_> = MODEL_LOGO_RULES
        .iter()
        .map(|rule| [rule.pattern, rule.logo])
        .collect();
    let rules = serde_json::to_string_pretty(&rules).expect("rules serialize");
    let cases = serde_json::to_string_pretty(MODEL_LOGO_CASES).expect("cases serialize");
    format!(
        "// Generated from the shared core model icon rules\n\
         // (chatshell_agent_core::model_logo) by `cargo test` in src-tauri.\n\
         // Do not edit this file manually.\n\n\
         /**\n * Ordered `[pattern, icon]` pairs: the first case-insensitive pattern\n \
         * found in a model id (then its display name) picks the icon, named\n \
         * after a file in `src/assets/avatars/models`.\n */\n\
         export const MODEL_LOGO_RULES: [string, string][] = {rules}\n\n\
         /** Model ids and the icon each must get; checked by the tests. */\n\
         export const MODEL_LOGO_CASES: [string, string | null][] = {cases}\n"
    )
}

/// Rewrites a generated frontend module only when its contents changed, so
/// an unchanged checkout stays clean.
#[cfg(test)]
fn write_generated(file: &str, contents: String) {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../src/types/generated")
        .join(file);
    if std::fs::read_to_string(&path).ok().as_deref() != Some(contents.as_str()) {
        std::fs::write(&path, contents).unwrap_or_else(|error| panic!("write {file}: {error}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Writes the frontend catalog module.
    #[test]
    fn export_bindings_provider_catalog() {
        write_generated("providerCatalog.ts", provider_catalog_ts());
    }

    /// Writes the frontend model icon module.
    #[test]
    fn export_bindings_model_logos() {
        write_generated("modelLogos.ts", model_logos_ts());
    }

    #[test]
    fn the_picker_lists_the_core_table() {
        let providers = chatshell_agent_core::builtin_providers();
        assert!(
            providers
                .iter()
                .any(|p| p.id == "chatgpt" && p.requires_sign_in)
        );
        assert!(providers.iter().any(|p| p.id == "tokenhub"));
    }

    #[test]
    fn sign_in_status_reads_the_keychain() {
        register_credential_vault();
        assert!(!provider_sign_in_status("copilot".into()).unwrap());
        crate::keychain::set_secret("provider_sign_in.copilot", "{\"token\":\"t\"}").unwrap();
        assert!(provider_sign_in_status("copilot".into()).unwrap());
        crate::keychain::delete_secret("provider_sign_in.copilot").unwrap();
        assert!(provider_sign_in_status("openai".into()).is_err());
    }
}
