//! URL fetching and storage logic

use std::sync::Arc;

use chatshell_agent_core::link_attachments::{self, LinkEvent};
use tauri::Emitter;

use super::super::AppState;
use crate::web_fetch::{self, FetchConfig, FetchMode, FetchedWebResource, LocalMethod};

/// Load fetch configuration from settings
pub(crate) async fn load_fetch_config(state: &AppState) -> FetchConfig {
    let mode = match state.db.get_setting("web_fetch_mode").await {
        Ok(Some(m)) if m == "api" => FetchMode::Api,
        _ => FetchMode::Local,
    };

    let local_method = match state.db.get_setting("web_fetch_local_method").await {
        Ok(Some(m)) => match m.as_str() {
            "fetch" => LocalMethod::FetchOnly,
            "headless" => LocalMethod::ChromeOnly,
            "obscura" => LocalMethod::ObscuraOnly,
            "webview" => LocalMethod::WebViewOnly,
            _ => LocalMethod::Auto,
        },
        _ => LocalMethod::Auto,
    };

    let jina_api_key = state
        .db
        .get_setting("jina_api_key")
        .await
        .ok()
        .flatten()
        .filter(|k| !k.is_empty());

    FetchConfig {
        mode,
        local_method,
        jina_api_key,
    }
}

/// Result of URL processing
pub(crate) struct UrlProcessingResult {
    pub fetched_resources: Vec<FetchedWebResource>,
}

/// Fetched resources already linked to `message_id`, in display order.
/// Regenerate re-projects these instead of fetching again.
pub(crate) async fn load_message_fetch_resources(
    state: &AppState,
    app: &tauri::AppHandle,
    message_id: &str,
) -> Vec<FetchedWebResource> {
    let Ok(root) = crate::storage::get_attachments_dir(app) else {
        return Vec::new();
    };
    link_attachments::message_links(&state.db, &root, message_id).await
}

/// Attach the user's web pages to the message through core
/// `link_attachments`, relaying its progress as the attachment events the
/// chat input listens to.
///
/// `reuse_fetch_result_ids` are existing `fetch_results` rows whose already-
/// stored content should be re-attached to this message without re-fetching.
/// `urls` are brand-new URLs that still need to be fetched.
pub(crate) async fn fetch_and_store_urls(
    state: &AppState,
    app: &tauri::AppHandle,
    urls: &[String],
    reuse_fetch_result_ids: &[String],
    user_message_id: &str,
    conversation_id: &str,
) -> UrlProcessingResult {
    if urls.is_empty() && reuse_fetch_result_ids.is_empty() {
        return UrlProcessingResult {
            fetched_resources: Vec::new(),
        };
    }
    let root = match crate::storage::get_attachments_dir(app) {
        Ok(root) => root,
        Err(e) => {
            tracing::error!("[url_processing] No attachments directory: {}", e);
            return UrlProcessingResult {
                fetched_resources: Vec::new(),
            };
        }
    };
    let (options, renderers) = web_fetch::link_chain(&load_fetch_config(state).await);
    let events = app.clone();
    let message_id = user_message_id.to_string();
    let conversation_id = conversation_id.to_string();
    let listener: link_attachments::LinkListener = Arc::new(move |event| {
        let (name, payload) = match event {
            LinkEvent::Started { urls } => (
                "attachment-processing-started",
                serde_json::json!({
                    "message_id": message_id,
                    "conversation_id": conversation_id,
                    "urls": urls,
                }),
            ),
            LinkEvent::Attached { attachment_id, url } => (
                "attachment-update",
                serde_json::json!({
                    "message_id": message_id,
                    "conversation_id": conversation_id,
                    "attachment_id": attachment_id,
                    "completed_url": url,
                }),
            ),
            LinkEvent::Finished { attachment_ids } => (
                "attachment-processing-complete",
                serde_json::json!({
                    "message_id": message_id,
                    "conversation_id": conversation_id,
                    "attachment_ids": attachment_ids,
                }),
            ),
        };
        let _ = events.emit(name, payload);
    });
    let attached = link_attachments::attach_links(
        &state.db,
        &root,
        user_message_id,
        urls,
        reuse_fetch_result_ids,
        options,
        renderers,
        listener,
    )
    .await;
    tracing::info!(
        "📄 [url_processing] Attached {} web resources",
        attached.resources.len()
    );
    UrlProcessingResult {
        fetched_resources: attached.resources,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;
    use crate::llm::capabilities::CapabilitiesCache;
    use crate::llm::tools::BashSessionManager;
    use crate::mcp::McpConnectionManager;
    use std::collections::HashMap;
    use tokio::sync::RwLock;

    /// AppState backed by a throwaway on-disk SQLite database, mirroring the
    /// setup used across the db test modules. Nothing here touches the
    /// network or the OS keychain stores the app itself would use.
    async fn test_state() -> (AppState, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::new(dir.path().join("t.db").to_str().unwrap())
            .await
            .unwrap();

        let state = AppState {
            db,
            generation_tasks: Arc::new(RwLock::new(HashMap::new())),
            streaming_replies: Default::default(),
            mcp_manager: Arc::new(McpConnectionManager::new()),
            pending_oauth: Arc::new(RwLock::new(HashMap::new())),
            bash_session_manager: Arc::new(BashSessionManager::new()),
            capabilities_cache: Arc::new(CapabilitiesCache::new()),
            sync_engine: Arc::new(std::sync::Mutex::new(None)),
            session: crate::commands::new_session(),
        };
        (state, dir)
    }

    #[tokio::test]
    async fn load_fetch_config_defaults_when_settings_absent() {
        let (state, _dir) = test_state().await;

        let config = load_fetch_config(&state).await;

        assert_eq!(config.mode, FetchMode::Local);
        assert_eq!(config.local_method, LocalMethod::Auto);
        assert_eq!(config.jina_api_key, None);
    }

    #[tokio::test]
    async fn load_fetch_config_mode_api_when_setting_is_api() {
        let (state, _dir) = test_state().await;
        state.db.set_setting("web_fetch_mode", "api").await.unwrap();

        let config = load_fetch_config(&state).await;

        assert_eq!(config.mode, FetchMode::Api);
    }

    /// Only the exact string "api" enables API mode; anything else —
    /// including case or whitespace variants — must stay local.
    #[tokio::test]
    async fn load_fetch_config_mode_local_for_unrecognized_values() {
        let (state, _dir) = test_state().await;
        for value in ["local", "", "API", "api ", "cloudflare"] {
            state.db.set_setting("web_fetch_mode", value).await.unwrap();

            let config = load_fetch_config(&state).await;

            assert_eq!(
                config.mode,
                FetchMode::Local,
                "for web_fetch_mode {value:?}"
            );
        }
    }

    #[tokio::test]
    async fn load_fetch_config_local_method_known_values() {
        let (state, _dir) = test_state().await;
        let cases = [
            ("fetch", LocalMethod::FetchOnly),
            ("headless", LocalMethod::ChromeOnly),
            ("obscura", LocalMethod::ObscuraOnly),
            ("webview", LocalMethod::WebViewOnly),
        ];
        for (value, expected) in cases {
            state
                .db
                .set_setting("web_fetch_local_method", value)
                .await
                .unwrap();

            let config = load_fetch_config(&state).await;

            assert_eq!(config.local_method, expected, "for local method {value:?}");
        }
    }

    /// Unknown, empty, or case-mangled methods fall back to Auto. "auto"
    /// itself is not a match arm — it lands in the fallback like the rest.
    #[tokio::test]
    async fn load_fetch_config_local_method_falls_back_to_auto() {
        let (state, _dir) = test_state().await;
        for value in ["auto", "", "chrome", "FETCH"] {
            state
                .db
                .set_setting("web_fetch_local_method", value)
                .await
                .unwrap();

            let config = load_fetch_config(&state).await;

            assert_eq!(
                config.local_method,
                LocalMethod::Auto,
                "for web_fetch_local_method {value:?}"
            );
        }
    }

    /// An empty key is indistinguishable from no key: it must not leak into
    /// the config as a blank credential.
    #[tokio::test]
    async fn load_fetch_config_empty_jina_key_is_dropped() {
        let (state, _dir) = test_state().await;
        state.db.set_setting("jina_api_key", "").await.unwrap();

        let config = load_fetch_config(&state).await;

        assert_eq!(config.jina_api_key, None);
    }

    #[tokio::test]
    async fn load_fetch_config_keeps_non_empty_jina_key() {
        let (state, _dir) = test_state().await;
        state
            .db
            .set_setting("jina_api_key", "jina-secret-123")
            .await
            .unwrap();

        let config = load_fetch_config(&state).await;

        assert_eq!(config.jina_api_key.as_deref(), Some("jina-secret-123"));
    }

    #[tokio::test]
    async fn load_fetch_config_applies_all_settings_together() {
        let (state, _dir) = test_state().await;
        state.db.set_setting("web_fetch_mode", "api").await.unwrap();
        state
            .db
            .set_setting("web_fetch_local_method", "webview")
            .await
            .unwrap();
        state
            .db
            .set_setting("jina_api_key", "jina-key")
            .await
            .unwrap();

        let config = load_fetch_config(&state).await;

        assert_eq!(config.mode, FetchMode::Api);
        assert_eq!(config.local_method, LocalMethod::WebViewOnly);
        assert_eq!(config.jina_api_key.as_deref(), Some("jina-key"));
    }

    /// A broken DB (pool closed) must degrade to safe defaults rather than
    /// erroring out of the fetch pipeline.
    #[tokio::test]
    async fn load_fetch_config_db_error_falls_back_to_defaults() {
        let (state, _dir) = test_state().await;
        state.db.pool().close().await;

        let config = load_fetch_config(&state).await;

        assert_eq!(config.mode, FetchMode::Local);
        assert_eq!(config.local_method, LocalMethod::Auto);
        assert_eq!(config.jina_api_key, None);
    }
}
