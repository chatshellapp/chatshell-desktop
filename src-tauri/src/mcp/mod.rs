//! MCP (Model Context Protocol) integration module
//!
//! This module provides functionality to connect to MCP servers and retrieve
//! tool definitions that can be used with LLM agents.

pub mod elicitation;
#[cfg(test)]
mod live_feature_tests;
#[cfg(test)]
mod live_tests;
pub(crate) use chatshell_agent_core::mcp::oauth;

pub use chatshell_agent_core::mcp::{
    McpConnectionManager, McpServerConnection, McpServerIcon, McpServerIconHook, McpTokenStore,
    McpToolsChanged, McpToolsChangedHook, TokenUpdate, resolve_shell_path, sync_tool_definitions,
};
pub use oauth::{
    OAuthAuthState, OAuthDiscoveryResult, OAuthTokens, discover, exchange_code, run_callback_server,
};

/// Where per-server tool definition JSON files live (read by `mcp_schema`).
pub fn tool_definitions_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> std::path::PathBuf {
    use tauri::Manager;
    app.path()
        .app_cache_dir()
        .map(|d| d.join("mcp-tools"))
        .unwrap_or_else(|_| std::env::temp_dir().join("chatshell-mcp-tools"))
}

/// Where resolved MCP server icons are cached (one JSON file per server).
pub fn icon_cache_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> std::path::PathBuf {
    use tauri::Manager;
    app.path()
        .app_cache_dir()
        .map(|d| d.join("mcp-icons"))
        .unwrap_or_else(|_| std::env::temp_dir().join("chatshell-mcp-icons"))
}

/// Emit `mcp-server-icon` when a server's icon was resolved, so tool calls
/// on that server swap the placeholder for it.
pub fn icon_hook<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> McpServerIconHook {
    use tauri::Emitter;
    std::sync::Arc::new(move |icon: McpServerIcon| {
        let _ = app.emit(
            "mcp-server-icon",
            serde_json::json!({
                "server_id": icon.server_id,
                "data_url": icon.data_url,
            }),
        );
    })
}

/// The app-level reaction to a server-reported tool list change: rewrite
/// that server's definition files (so `mcp_schema` sees new tools without a
/// reconnect) and emit `mcp-tools-changed` for the settings UI. The model's
/// catalog picks the change up on the next turn.
pub fn tools_changed_hook<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> McpToolsChangedHook {
    use tauri::Emitter;
    std::sync::Arc::new(move |change: McpToolsChanged| {
        let dir = tool_definitions_dir(&app);
        if let Err(e) = sync_tool_definitions(&dir, &change.server_name, &change.tools) {
            tracing::warn!(
                "⚠️ Could not rewrite tool definitions for '{}': {e:#}",
                change.server_name
            );
        }
        let _ = app.emit(
            "mcp-tools-changed",
            serde_json::json!({
                "server_id": change.server_id,
                "server_name": change.server_name,
                "tool_count": change.tools.len(),
            }),
        );
    })
}
