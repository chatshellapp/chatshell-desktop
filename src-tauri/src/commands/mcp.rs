//! MCP server management commands

use super::AppState;
use crate::mcp::oauth;
use crate::models::{
    CreateToolRequest, McpAuthType, McpConfig, McpTransportType, OAuthMetadata, Tool,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::Duration;
use tauri::State;
use tokio::sync::oneshot;
use tokio::time::timeout;
use ts_rs::TS;

/// Default OAuth client ID for ChatShell (public client, no secret)
const MCP_OAUTH_CLIENT_ID: &str = oauth::FALLBACK_CLIENT_ID;
/// The name this app registers under (RFC 7591 `client_name`).
const MCP_OAUTH_CLIENT_NAME: &str = "ChatShell Desktop";

/// `McpTokenStore` backed by the `tools` table: refreshed grants are written
/// with the same columns and config JSON shape `complete_mcp_oauth` uses, so
/// they sync to other devices like a fresh sign-in.
pub struct DbMcpTokenStore {
    db: crate::db::Database,
}

impl DbMcpTokenStore {
    pub fn new(db: crate::db::Database) -> Self {
        Self { db }
    }
}

#[async_trait::async_trait]
impl crate::mcp::McpTokenStore for DbMcpTokenStore {
    async fn load(&self, server_id: &str) -> anyhow::Result<Tool> {
        self.db.get_tool(server_id).await
    }

    async fn save_grant(
        &self,
        server_id: &str,
        token: crate::mcp::TokenUpdate,
        metadata: OAuthMetadata,
    ) -> anyhow::Result<Tool> {
        match token {
            crate::mcp::TokenUpdate::Keep => {}
            crate::mcp::TokenUpdate::Set(encrypted) => {
                self.db
                    .set_tool_auth_token(server_id, Some(&encrypted))
                    .await?
            }
            crate::mcp::TokenUpdate::Clear => self.db.set_tool_auth_token(server_id, None).await?,
        }
        let tool = self.db.get_tool(server_id).await?;
        let mut config = tool.parse_mcp_config().unwrap_or_else(McpConfig::http);
        config.oauth_metadata = Some(metadata);
        self.db
            .update_tool(
                server_id,
                CreateToolRequest {
                    name: tool.name.clone(),
                    r#type: tool.r#type.clone(),
                    endpoint: tool.endpoint.clone(),
                    config: Some(config.to_json()?),
                    description: tool.description.clone(),
                    is_enabled: Some(tool.is_enabled),
                },
            )
            .await
    }
}

/// State for a pending OAuth flow (stored in AppState.pending_oauth)
pub struct PendingOAuthState {
    pub rx: oneshot::Receiver<(String, String)>,
    pub auth_state: oauth::OAuthAuthState,
    pub discovery: oauth::OAuthDiscoveryResult,
    pub client_id: String,
    pub client_secret: Option<String>,
}

/// MCP tool info returned from server
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpToolInfo {
    pub name: String,
    pub description: Option<String>,
}

/// MCP server configuration for frontend
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpServerConfig {
    pub transport: String, // "http" or "stdio"
    pub command: Option<String>,
    pub args: Option<Vec<String>>,
    pub env: Option<HashMap<String, String>>,
    pub cwd: Option<String>,
    pub auth_type: Option<String>, // "none", "bearer", "oauth"
    pub oauth_metadata: Option<OAuthMetadataDto>,
    pub headers: Option<HashMap<String, String>>,
    #[serde(default)]
    pub tool_call_timeout_secs: Option<u64>,
    #[serde(default)]
    pub reset_timeout_on_progress: Option<bool>,
    #[serde(default)]
    pub max_tool_call_duration_secs: Option<u64>,
    #[serde(default)]
    pub trust_annotations: Option<bool>,
    #[serde(default)]
    pub prefer_2026_protocol: Option<bool>,
}

/// OAuth metadata DTO for frontend
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthMetadataDto {
    pub authorization_server_url: String,
    pub client_id: Option<String>,
    pub scopes: Option<Vec<String>>,
    pub token_expires_at: Option<i64>,
    #[serde(default)]
    pub token_endpoint: Option<String>,
    pub is_authorized: bool,
}

impl From<McpConfig> for McpServerConfig {
    fn from(config: McpConfig) -> Self {
        Self {
            transport: match config.transport {
                McpTransportType::Http => "http".to_string(),
                McpTransportType::Stdio => "stdio".to_string(),
            },
            command: config.command,
            args: config.args,
            env: config.env,
            cwd: config.cwd,
            auth_type: config.auth_type.map(|a| match a {
                crate::models::McpAuthType::None => "none".to_string(),
                crate::models::McpAuthType::Bearer => "bearer".to_string(),
                crate::models::McpAuthType::Oauth => "oauth".to_string(),
            }),
            oauth_metadata: config.oauth_metadata.map(|m| OAuthMetadataDto {
                authorization_server_url: m.authorization_server_url,
                client_id: m.client_id,
                scopes: m.scopes,
                token_expires_at: m.token_expires_at,
                token_endpoint: m.token_endpoint,
                is_authorized: m.is_authorized,
            }),
            headers: config.headers,
            tool_call_timeout_secs: config.tool_call_timeout_secs,
            reset_timeout_on_progress: config.reset_timeout_on_progress,
            max_tool_call_duration_secs: config.max_tool_call_duration_secs,
            trust_annotations: config.trust_annotations,
            prefer_2026_protocol: config.prefer_2026_protocol,
        }
    }
}

impl From<McpServerConfig> for McpConfig {
    fn from(config: McpServerConfig) -> Self {
        Self {
            transport: match config.transport.as_str() {
                "stdio" => McpTransportType::Stdio,
                _ => McpTransportType::Http,
            },
            command: config.command,
            args: config.args,
            env: config.env,
            cwd: config.cwd,
            auth_type: config.auth_type.as_deref().map(|s| match s {
                "bearer" => crate::models::McpAuthType::Bearer,
                "oauth" => crate::models::McpAuthType::Oauth,
                _ => crate::models::McpAuthType::None,
            }),
            oauth_metadata: config.oauth_metadata.map(|m| crate::models::OAuthMetadata {
                authorization_server_url: m.authorization_server_url,
                client_id: m.client_id,
                scopes: m.scopes,
                token_expires_at: m.token_expires_at,
                token_endpoint: m.token_endpoint,
                is_authorized: m.is_authorized,
            }),
            headers: config.headers,
            tool_call_timeout_secs: config.tool_call_timeout_secs,
            reset_timeout_on_progress: config.reset_timeout_on_progress,
            max_tool_call_duration_secs: config.max_tool_call_duration_secs,
            trust_annotations: config.trust_annotations,
            prefer_2026_protocol: config.prefer_2026_protocol,
        }
    }
}

/// Copy the transport-independent client settings (call deadlines,
/// annotation trust) from a frontend config.
fn apply_client_settings(config: &mut McpConfig, cfg: &McpServerConfig) {
    config.tool_call_timeout_secs = cfg.tool_call_timeout_secs;
    config.reset_timeout_on_progress = cfg.reset_timeout_on_progress;
    config.max_tool_call_duration_secs = cfg.max_tool_call_duration_secs;
    config.trust_annotations = cfg.trust_annotations;
    config.prefer_2026_protocol = cfg.prefer_2026_protocol;
}

/// Create a new MCP server configuration
#[tauri::command]
pub async fn create_mcp_server(
    state: State<'_, AppState>,
    name: String,
    endpoint: Option<String>,
    description: Option<String>,
    config: Option<McpServerConfig>,
) -> Result<Tool, String> {
    // Determine transport type and validate
    let (final_endpoint, final_config) = if let Some(cfg) = config {
        let transport = cfg.transport.as_str();
        match transport {
            "stdio" => {
                if cfg.command.is_none() {
                    return Err("STDIO transport requires a command".to_string());
                }
                let mcp_config: McpConfig = cfg.into();
                tracing::info!(
                    "🔌 Creating STDIO MCP server: {} (command: {:?}, env_vars: {}, args: {:?})",
                    name,
                    mcp_config.command,
                    mcp_config
                        .env
                        .as_ref()
                        .map(|e| format!("{:?}", e.keys().collect::<Vec<_>>()))
                        .unwrap_or_else(|| "none".to_string()),
                    mcp_config.args,
                );
                let json = mcp_config.to_json().map_err(|e| e.to_string())?;
                tracing::debug!("  Stored config JSON: {}", json);
                (None, Some(json))
            }
            "http" | _ => {
                let ep = endpoint.ok_or("HTTP transport requires an endpoint URL")?;
                tracing::info!("🔌 Creating HTTP MCP server: {} at {}", name, ep);
                let mut mcp_config = McpConfig::http();
                apply_client_settings(&mut mcp_config, &cfg);
                mcp_config.headers = cfg.headers;
                (
                    Some(ep),
                    Some(mcp_config.to_json().map_err(|e| e.to_string())?),
                )
            }
        }
    } else {
        // Backward compatibility: no config means HTTP transport
        let ep = endpoint.ok_or("HTTP transport requires an endpoint URL")?;
        tracing::info!("🔌 Creating HTTP MCP server: {} at {}", name, ep);
        let mcp_config = McpConfig::http();
        (
            Some(ep),
            Some(mcp_config.to_json().map_err(|e| e.to_string())?),
        )
    };

    let req = CreateToolRequest {
        name,
        r#type: "mcp".to_string(),
        endpoint: final_endpoint,
        config: final_config,
        description,
        is_enabled: Some(true),
    };

    state.db.create_tool(req).await.map_err(|e| e.to_string())
}

/// List all MCP servers and builtin tools
/// Returns both MCP servers (type='mcp') and builtin tools (type='builtin')
/// for use in the tools selection dialog
/// Check or open, in the background, the MCP connections the next send in
/// this conversation will use (the assistant's servers and the
/// conversation's enabled ones), so the send does not wait for them.
/// Returns at once; failures surface on the send as before.
#[tauri::command]
pub async fn prewarm_mcp_connections(
    state: State<'_, AppState>,
    conversation_id: Option<String>,
    assistant_id: Option<String>,
) -> Result<(), String> {
    let mut ids = Vec::new();
    if let Some(assistant_id) = assistant_id.as_deref()
        && let Ok(tool_ids) = state.db.get_assistant_tool_ids(assistant_id).await
    {
        ids.extend(tool_ids);
    }
    if let Some(conversation_id) = conversation_id.as_deref()
        && let Ok(settings) = state.db.get_conversation_settings(conversation_id).await
    {
        ids.extend(settings.enabled_mcp_server_ids);
    }
    ids.sort();
    ids.dedup();
    if ids.is_empty() {
        return Ok(());
    }
    let servers: Vec<Tool> = state
        .db
        .get_tools_by_ids(&ids)
        .await
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|tool| tool.r#type == "mcp" && tool.is_enabled)
        .collect();
    if !servers.is_empty() {
        state.mcp_manager.prewarm(servers);
    }
    Ok(())
}

#[tauri::command]
pub async fn list_mcp_servers(state: State<'_, AppState>) -> Result<Vec<Tool>, String> {
    // Return all tools (MCP + builtin) so the UI can display both
    state.db.list_tools().await.map_err(|e| e.to_string())
}

/// Get a specific MCP server
#[tauri::command]
pub async fn get_mcp_server(state: State<'_, AppState>, id: String) -> Result<Tool, String> {
    state.db.get_tool(&id).await.map_err(|e| e.to_string())
}

/// Update an MCP server configuration
#[tauri::command]
pub async fn update_mcp_server(
    state: State<'_, AppState>,
    id: String,
    name: String,
    endpoint: Option<String>,
    description: Option<String>,
    config: Option<McpServerConfig>,
    is_enabled: Option<bool>,
) -> Result<Tool, String> {
    // Disconnect existing connection
    state.mcp_manager.disconnect(&id).await;

    // Preserve existing OAuth metadata if not changing auth
    let existing_tool = state.db.get_tool(&id).await.map_err(|e| e.to_string())?;
    let existing_config = existing_tool.parse_mcp_config();

    // Determine transport type and validate
    let (final_endpoint, final_config) = if let Some(cfg) = config {
        let transport = cfg.transport.as_str();
        match transport {
            "stdio" => {
                if cfg.command.is_none() {
                    return Err("STDIO transport requires a command".to_string());
                }
                let mcp_config: McpConfig = cfg.into();
                tracing::info!(
                    "📝 Updating STDIO MCP server: {} (command: {:?}, env_vars: {}, args: {:?})",
                    name,
                    mcp_config.command,
                    mcp_config
                        .env
                        .as_ref()
                        .map(|e| format!("{:?}", e.keys().collect::<Vec<_>>()))
                        .unwrap_or_else(|| "none".to_string()),
                    mcp_config.args,
                );
                let json = mcp_config.to_json().map_err(|e| e.to_string())?;
                tracing::debug!("  Stored config JSON: {}", json);
                (None, Some(json))
            }
            "http" | _ => {
                let ep = endpoint.ok_or("HTTP transport requires an endpoint URL")?;
                tracing::info!("📝 Updating HTTP MCP server: {} at {}", name, ep);
                let mut mcp_config = McpConfig::http();
                apply_client_settings(&mut mcp_config, &cfg);
                mcp_config.headers = cfg.headers;
                // Preserve existing OAuth state
                if let Some(ref ec) = existing_config {
                    mcp_config.auth_type = ec.auth_type;
                    mcp_config.oauth_metadata = ec.oauth_metadata.clone();
                }
                (
                    Some(ep),
                    Some(mcp_config.to_json().map_err(|e| e.to_string())?),
                )
            }
        }
    } else {
        // Backward compatibility: no config means HTTP transport
        let ep = endpoint.ok_or("HTTP transport requires an endpoint URL")?;
        tracing::info!("📝 Updating HTTP MCP server: {} at {}", name, ep);
        let mcp_config = McpConfig::http();
        (
            Some(ep),
            Some(mcp_config.to_json().map_err(|e| e.to_string())?),
        )
    };

    let req = CreateToolRequest {
        name,
        r#type: "mcp".to_string(),
        endpoint: final_endpoint,
        config: final_config,
        description,
        is_enabled,
    };

    state
        .db
        .update_tool(&id, req)
        .await
        .map_err(|e| e.to_string())
}

/// Delete an MCP server configuration
#[tauri::command]
pub async fn delete_mcp_server(state: State<'_, AppState>, id: String) -> Result<(), String> {
    tracing::info!("🗑️ Deleting MCP server: {}", id);

    // Disconnect if connected
    state.mcp_manager.disconnect(&id).await;

    state.db.delete_tool(&id).await.map_err(|e| e.to_string())
}

/// Toggle MCP server enabled status
#[tauri::command]
pub async fn toggle_mcp_server(state: State<'_, AppState>, id: String) -> Result<Tool, String> {
    state
        .db
        .toggle_tool_enabled(&id)
        .await
        .map_err(|e| e.to_string())
}

/// Set all tools of a given type to enabled or disabled
#[tauri::command]
pub async fn set_all_tools_enabled(
    state: State<'_, AppState>,
    tool_type: String,
    enabled: bool,
) -> Result<Vec<Tool>, String> {
    state
        .db
        .set_all_tools_enabled(&tool_type, enabled)
        .await
        .map_err(|e| e.to_string())
}

/// Test connection to an MCP server via HTTP endpoint
#[tauri::command]
pub async fn test_mcp_connection(
    state: State<'_, AppState>,
    endpoint: String,
) -> Result<Vec<McpToolInfo>, String> {
    tracing::info!("🧪 Testing HTTP MCP connection to: {}", endpoint);

    let tools = state
        .mcp_manager
        .test_http_connection(&endpoint)
        .await
        .map_err(|e| format!("{:#}", e))?;

    Ok(tools
        .into_iter()
        .map(|t| McpToolInfo {
            name: t.name.to_string(),
            description: t.description.map(|d| d.to_string()),
        })
        .collect())
}

/// Test connection to an MCP server via STDIO
#[tauri::command]
pub async fn test_mcp_stdio_connection(
    state: State<'_, AppState>,
    config: McpServerConfig,
) -> Result<Vec<McpToolInfo>, String> {
    tracing::info!(
        "🧪 Testing STDIO MCP connection: {:?} (env_vars: {})",
        config.command,
        config
            .env
            .as_ref()
            .map(|e| format!("{:?}", e.keys().collect::<Vec<_>>()))
            .unwrap_or_else(|| "none".to_string()),
    );

    if config.command.is_none() {
        return Err("STDIO transport requires a command".to_string());
    }

    let mcp_config: McpConfig = config.into();

    let tools = state
        .mcp_manager
        .test_stdio_connection(&mcp_config)
        .await
        .map_err(|e| format!("{:#}", e))?;

    Ok(tools
        .into_iter()
        .map(|t| McpToolInfo {
            name: t.name.to_string(),
            description: t.description.map(|d| d.to_string()),
        })
        .collect())
}

/// Disconnect from an MCP server, clearing its cached connection
#[tauri::command]
pub async fn disconnect_mcp_server(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.mcp_manager.disconnect(&id).await;
    Ok(())
}

/// List tools available from an MCP server
#[tauri::command]
pub async fn list_mcp_server_tools(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<McpToolInfo>, String> {
    let tool = state.db.get_tool(&id).await.map_err(|e| e.to_string())?;

    let connection = state
        .mcp_manager
        .get_or_connect(&tool)
        .await
        .map_err(|e| format!("{:#}", e))?;

    Ok(connection
        .mcp_tools
        .into_iter()
        .map(|t| McpToolInfo {
            name: t.name.to_string(),
            description: t.description.map(|d| d.to_string()),
        })
        .collect())
}

/// Get MCP servers enabled for a conversation
#[tauri::command]
pub async fn get_conversation_mcp_servers(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<Vec<Tool>, String> {
    let settings = state
        .db
        .get_conversation_settings(&conversation_id)
        .await
        .map_err(|e| e.to_string())?;

    if settings.enabled_mcp_server_ids.is_empty() {
        return Ok(Vec::new());
    }

    state
        .db
        .get_tools_by_ids(&settings.enabled_mcp_server_ids)
        .await
        .map_err(|e| e.to_string())
}

// --- OAuth commands ---

#[derive(Debug, Serialize, Deserialize)]
pub struct StartOAuthResult {
    pub auth_url: String,
    pub redirect_uri: String,
}

/// Start OAuth flow for an HTTP MCP server: discover, build auth URL, start callback server
#[tauri::command]
pub async fn start_mcp_oauth(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<StartOAuthResult, String> {
    let tool = state
        .db
        .get_tool(&server_id)
        .await
        .map_err(|e| e.to_string())?;
    let config = tool.parse_mcp_config().ok_or("Invalid MCP config")?;
    if config.transport != McpTransportType::Http {
        return Err("OAuth is only supported for HTTP transport".to_string());
    }
    let endpoint = tool
        .endpoint
        .as_ref()
        .ok_or("HTTP MCP server has no endpoint")?;

    let http_client = reqwest::Client::new();
    let discovery = oauth::discover(&http_client, endpoint)
        .await
        .map_err(|e| e.to_string())?;

    let (port, rx) = oauth::run_callback_server()
        .await
        .map_err(|e| e.to_string())?;

    let redirect_uri = format!("http://127.0.0.1:{}/callback", port);

    let (client_id, client_secret) = if let Some(ref reg_url) = discovery.registration_endpoint {
        oauth::register_client(&http_client, reg_url, &redirect_uri, MCP_OAUTH_CLIENT_NAME)
            .await
            .map_err(|e| e.to_string())?
    } else {
        (MCP_OAUTH_CLIENT_ID.to_string(), None)
    };

    let auth_state = oauth::start_authorization(
        &discovery,
        &redirect_uri,
        &client_id,
        client_secret.as_deref(),
    )
    .map_err(|e| e.to_string())?;

    let auth_url = auth_state.auth_url.clone();
    let pending = PendingOAuthState {
        rx,
        auth_state,
        discovery,
        client_id,
        client_secret,
    };
    {
        let mut map = state.pending_oauth.write().await;
        map.insert(server_id, pending);
    }

    Ok(StartOAuthResult {
        auth_url,
        redirect_uri,
    })
}

/// Complete OAuth flow after user authorized: wait for callback, exchange code, store tokens
#[tauri::command]
pub async fn complete_mcp_oauth(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Tool, String> {
    let pending = {
        let mut map = state.pending_oauth.write().await;
        map.remove(&server_id)
            .ok_or("No pending OAuth for this server")?
    };

    let (code, state_param) = timeout(Duration::from_secs(300), pending.rx)
        .await
        .map_err(|_| "OAuth callback timeout")?
        .map_err(|_| "OAuth callback channel closed")?;

    // The redirect must answer this sign-in (CSRF protection).
    if state_param != pending.auth_state.state {
        return Err("The sign-in response does not match this sign-in".to_string());
    }
    let http_client = reqwest::Client::new();
    let tokens = oauth::exchange_code(
        &http_client,
        &pending.discovery,
        &pending.auth_state.redirect_uri,
        &pending.client_id,
        pending.client_secret.as_deref(),
        &code,
        &pending.auth_state.pkce_verifier,
    )
    .await
    .map_err(|e| e.to_string())?;

    // Store OAuth tokens encrypted in SQLite (not the OS keychain)
    let oauth_json = serde_json::json!({
        "access_token": tokens.access_token,
        "refresh_token": tokens.refresh_token,
    });
    let encrypted = crate::crypto::encrypt(&oauth_json.to_string()).map_err(|e| e.to_string())?;
    state
        .db
        .set_tool_auth_token(&server_id, Some(&encrypted))
        .await
        .map_err(|e| e.to_string())?;

    let expires_at = tokens
        .expires_in_secs
        .map(|s| chrono::Utc::now().timestamp() + s as i64);

    let mut tool = state
        .db
        .get_tool(&server_id)
        .await
        .map_err(|e| e.to_string())?;
    let mut config: McpConfig = tool.parse_mcp_config().unwrap_or_else(McpConfig::http);
    config.auth_type = Some(McpAuthType::Oauth);
    config.oauth_metadata = Some(OAuthMetadata {
        authorization_server_url: pending.discovery.authorization_server_url,
        client_id: Some(pending.client_id),
        scopes: Some(pending.discovery.scopes_supported),
        token_expires_at: expires_at,
        token_endpoint: Some(pending.discovery.token_endpoint),
        is_authorized: true,
    });
    tool.config = Some(config.to_json().map_err(|e| e.to_string())?);
    state
        .db
        .update_tool(
            &server_id,
            CreateToolRequest {
                name: tool.name.clone(),
                r#type: tool.r#type.clone(),
                endpoint: tool.endpoint.clone(),
                config: tool.config.clone(),
                description: tool.description.clone(),
                is_enabled: Some(tool.is_enabled),
            },
        )
        .await
        .map_err(|e| e.to_string())?;

    state.mcp_manager.disconnect(&server_id).await;

    state
        .db
        .get_tool(&server_id)
        .await
        .map_err(|e| e.to_string())
}

#[derive(Debug, Serialize, Deserialize)]
pub struct OAuthStatusResult {
    pub is_authorized: bool,
    pub token_expires_at: Option<i64>,
}

/// Check OAuth authorization status for an MCP server
#[tauri::command]
pub async fn check_mcp_oauth_status(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<OAuthStatusResult, String> {
    let tool = state
        .db
        .get_tool(&server_id)
        .await
        .map_err(|e| e.to_string())?;
    let config = tool.parse_mcp_config().unwrap_or_else(McpConfig::http);
    let meta = match &config.oauth_metadata {
        Some(m) => m,
        None => {
            return Ok(OAuthStatusResult {
                is_authorized: false,
                token_expires_at: None,
            });
        }
    };
    let has_token = tool.auth_token.is_some();
    Ok(OAuthStatusResult {
        is_authorized: meta.is_authorized && has_token,
        token_expires_at: meta.token_expires_at,
    })
}

/// Revoke OAuth tokens for an MCP server
#[tauri::command]
pub async fn revoke_mcp_oauth(state: State<'_, AppState>, server_id: String) -> Result<(), String> {
    state
        .db
        .set_tool_auth_token(&server_id, None)
        .await
        .map_err(|e| e.to_string())?;
    state.mcp_manager.disconnect(&server_id).await;

    let mut tool = state
        .db
        .get_tool(&server_id)
        .await
        .map_err(|e| e.to_string())?;
    if let Some(mut config) = tool.parse_mcp_config() {
        if let Some(meta) = config.oauth_metadata.as_ref() {
            config.oauth_metadata = Some(OAuthMetadata {
                authorization_server_url: meta.authorization_server_url.clone(),
                client_id: meta.client_id.clone(),
                scopes: meta.scopes.clone(),
                token_expires_at: None,
                token_endpoint: meta.token_endpoint.clone(),
                is_authorized: false,
            });
        }
        tool.config = Some(config.to_json().map_err(|e| e.to_string())?);
        state
            .db
            .update_tool(
                &server_id,
                CreateToolRequest {
                    name: tool.name.clone(),
                    r#type: tool.r#type.clone(),
                    endpoint: tool.endpoint.clone(),
                    config: tool.config.clone(),
                    description: tool.description.clone(),
                    is_enabled: Some(tool.is_enabled),
                },
            )
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Store a manual Bearer token for an MCP server (HTTP transport).
/// The token is encrypted with AES-256-GCM and stored in SQLite (not the OS keychain).
#[tauri::command]
pub async fn set_mcp_bearer_token(
    state: State<'_, AppState>,
    server_id: String,
    token: String,
) -> Result<(), String> {
    let encrypted = crate::crypto::encrypt(&token).map_err(|e| e.to_string())?;
    state
        .db
        .set_tool_auth_token(&server_id, Some(&encrypted))
        .await
        .map_err(|e| e.to_string())?;
    state.mcp_manager.disconnect(&server_id).await;
    Ok(())
}

/// Result of probing an MCP endpoint for OAuth discovery
#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProbeResult {
    pub status: String, // "ok", "needs_oauth", "error"
    #[ts(optional)]
    pub error: Option<String>,
    #[ts(optional)]
    pub authorization_server_url: Option<String>,
    #[ts(optional)]
    pub authorization_endpoint: Option<String>,
    #[ts(optional)]
    pub token_endpoint: Option<String>,
    #[ts(optional)]
    pub registration_endpoint: Option<String>,
    #[ts(optional)]
    pub scopes_supported: Option<Vec<String>>,
}

/// Probe an MCP endpoint: try connecting with custom headers. If 401, run
/// RFC 9728 / RFC 8414 discovery. Returns discovery result or error.
#[tauri::command]
pub async fn probe_mcp_endpoint(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<ProbeResult, String> {
    let tool = state
        .db
        .get_tool(&server_id)
        .await
        .map_err(|e| e.to_string())?;

    let config = tool.parse_mcp_config().unwrap_or_else(McpConfig::http);
    if config.transport != McpTransportType::Http {
        return Ok(ProbeResult {
            status: "error".to_string(),
            error: Some("Probe only applies to HTTP transport".to_string()),
            authorization_server_url: None,
            authorization_endpoint: None,
            token_endpoint: None,
            registration_endpoint: None,
            scopes_supported: None,
        });
    }

    let endpoint = tool
        .endpoint
        .as_ref()
        .ok_or("HTTP MCP server has no endpoint")?;

    let http_client = {
        let mut builder = reqwest::Client::builder();
        if let Some(ref headers) = config.headers {
            let mut header_map = reqwest::header::HeaderMap::new();
            for (k, v) in headers {
                if let (Ok(name), Ok(val)) = (
                    reqwest::header::HeaderName::from_bytes(k.as_bytes()),
                    reqwest::header::HeaderValue::from_str(v),
                ) {
                    header_map.insert(name, val);
                }
            }
            builder = builder.default_headers(header_map);
        }
        builder.build().map_err(|e| e.to_string())?
    };

    // 1. Probe endpoint
    let resp = http_client
        .get(endpoint.as_str())
        .send()
        .await
        .map_err(|e| format!("Failed to probe endpoint: {}", e))?;

    if resp.status() != reqwest::StatusCode::UNAUTHORIZED {
        return Ok(ProbeResult {
            status: "ok".to_string(),
            error: None,
            authorization_server_url: None,
            authorization_endpoint: None,
            token_endpoint: None,
            registration_endpoint: None,
            scopes_supported: None,
        });
    }

    // 2. Got 401, run OAuth discovery
    tracing::info!("🔐 Got 401 from {}, running OAuth discovery...", endpoint);
    match oauth::discover(&http_client, endpoint).await {
        Ok(discovery) => {
            tracing::info!(
                "✅ OAuth discovery successful: AS={}",
                discovery.authorization_server_url
            );
            Ok(ProbeResult {
                status: "needs_oauth".to_string(),
                error: None,
                authorization_server_url: Some(discovery.authorization_server_url),
                authorization_endpoint: Some(discovery.authorization_endpoint),
                token_endpoint: Some(discovery.token_endpoint),
                registration_endpoint: discovery.registration_endpoint,
                scopes_supported: Some(discovery.scopes_supported),
            })
        }
        Err(e) => {
            tracing::warn!("❌ OAuth discovery failed: {}", e);
            Ok(ProbeResult {
                status: "error".to_string(),
                error: Some(format!("OAuth discovery failed: {}", e)),
                authorization_server_url: None,
                authorization_endpoint: None,
                token_endpoint: None,
                registration_endpoint: None,
                scopes_supported: None,
            })
        }
    }
}

/// Answer a server's elicitation request (`accept` with `content` for a
/// form, `decline`, or `cancel`). False when the request is unknown or
/// already closed (timeout, server cancelled) — the dialog is gone then.
/// The core validates and scans accepted content before it reaches the
/// server.
#[tauri::command]
pub async fn resolve_mcp_elicitation(
    broker: State<'_, std::sync::Arc<crate::mcp::elicitation::ElicitationBroker>>,
    request_id: String,
    action: String,
    content: Option<serde_json::Value>,
) -> Result<bool, String> {
    let answer = crate::mcp::elicitation::parse_answer(&action, content)
        .ok_or_else(|| format!("Unknown elicitation action: {action}"))?;
    Ok(broker.answer(&request_id, answer))
}

/// Prompts one MCP server offers (FR-13).
#[derive(Debug, Clone, Serialize)]
pub struct McpServerPrompts {
    pub server_id: String,
    pub server_name: String,
    pub prompts: Vec<chatshell_agent_core::mcp::McpPromptInfo>,
}

/// List the prompts of the given servers for the composer picker. Servers
/// that fail to connect or offer no prompts are left out (the chat's
/// sign-in banner reports auth failures on send).
#[tauri::command]
pub async fn list_mcp_prompts(
    state: State<'_, AppState>,
    server_ids: Vec<String>,
) -> Result<Vec<McpServerPrompts>, String> {
    let tools = state
        .db
        .get_tools_by_ids(&server_ids)
        .await
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for tool in tools
        .into_iter()
        .filter(|t| t.r#type == "mcp" && t.is_enabled)
    {
        let connection = match state.mcp_manager.get_or_connect(&tool).await {
            Ok(c) => c,
            Err(e) => {
                tracing::warn!("⚠️ Prompts unavailable for '{}': {e:#}", tool.name);
                continue;
            }
        };
        match chatshell_agent_core::mcp::list_all_prompts_bounded(&connection.client, &tool.name)
            .await
        {
            Ok(prompts) if !prompts.is_empty() => out.push(McpServerPrompts {
                server_id: tool.id.clone(),
                server_name: tool.name.clone(),
                prompts,
            }),
            Ok(_) => {}
            Err(e) => tracing::warn!("⚠️ Listing prompts of '{}' failed: {e:#}", tool.name),
        }
    }
    Ok(out)
}

/// Render one prompt for insertion into the composer (never sent on its
/// own: the user reviews it first). Arguments are scanned first.
#[tauri::command]
pub async fn get_mcp_prompt(
    state: State<'_, AppState>,
    server_id: String,
    name: String,
    arguments: std::collections::BTreeMap<String, String>,
) -> Result<String, String> {
    let tool = state
        .db
        .get_tool(&server_id)
        .await
        .map_err(|e| e.to_string())?;
    let connection = state
        .mcp_manager
        .get_or_connect(&tool)
        .await
        .map_err(|e| format!("{e:#}"))?;
    chatshell_agent_core::mcp::get_prompt_text(
        &connection.client,
        &name,
        arguments,
        Some(&connection.handler()),
    )
    .await
    .map_err(|e| format!("{e:#}"))
}
