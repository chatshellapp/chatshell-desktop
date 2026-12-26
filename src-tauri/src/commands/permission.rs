//! Permission gate commands: the frontend's answer to an approval request.

use super::AppState;
use crate::llm::permission::{ApprovalAnswer, ApprovalDecision, persistent_grants};
use serde::Deserialize;
use tauri::State;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvePermissionRequest {
    pub request_id: String,
    /// `allow-once` | `allow-session` | `deny`
    pub decision: String,
    /// "Remember on this device": persist the call's remember scope when
    /// the decision allows it. Ignored for denials and forced prompts.
    #[serde(default)]
    pub remember: bool,
}

/// Deliver the user's approval decision. Returns false when the request
/// is unknown or already closed (timeout, stream end) — the frontend can
/// ignore that (its dialog is already gone).
#[tauri::command]
pub async fn resolve_permission(
    state: State<'_, AppState>,
    request: ResolvePermissionRequest,
) -> Result<bool, String> {
    let Some(decision) = ApprovalDecision::parse(&request.decision) else {
        return Err(format!("Unknown permission decision: {}", request.decision));
    };
    Ok(state.session.gate().answer(
        &request.request_id,
        ApprovalAnswer {
            decision,
            remember: request.remember,
        },
    ))
}

/// Number of approvals remembered on this device.
#[tauri::command]
pub async fn count_permission_grants() -> Result<usize, String> {
    let Some(store) = persistent_grants() else {
        return Ok(0);
    };
    let store = store.clone();
    tokio::task::spawn_blocking(move || store.count())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))
}

/// Forget every approval remembered on this device. Returns how many
/// were removed.
#[tauri::command]
pub async fn clear_permission_grants() -> Result<usize, String> {
    let Some(store) = persistent_grants() else {
        return Ok(0);
    };
    let store = store.clone();
    tokio::task::spawn_blocking(move || store.clear())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))
}

// ---------------------------------------------------------------------------
// Saved rules for shell commands
// ---------------------------------------------------------------------------

fn rule_store() -> Result<chatshell_agent_core::cli_rules::RuleStore, String> {
    crate::llm::permission::cli_rule_store()
        .cloned()
        .ok_or_else(|| "Rule store is not available".to_string())
}

async fn with_rule_store<T: Send + 'static>(
    action: impl FnOnce(chatshell_agent_core::cli_rules::RuleStore) -> anyhow::Result<T>
    + Send
    + 'static,
) -> Result<T, String> {
    let store = rule_store()?;
    tokio::task::spawn_blocking(move || action(store))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))
}

/// Every rule saved on this device.
#[tauri::command]
pub async fn list_cli_rules() -> Result<Vec<chatshell_agent_core::cli_rules::SavedRule>, String> {
    with_rule_store(|store| store.load()).await
}

/// Save rules (from Settings, or from an auto-mode marker's "Always
/// allow"). Each rule is validated; the error names the first problem.
#[tauri::command]
pub async fn add_cli_rules(
    rules: Vec<chatshell_agent_core::cli_rules::SavedRule>,
) -> Result<Vec<chatshell_agent_core::cli_rules::SavedRule>, String> {
    with_rule_store(move |store| store.add(&rules)).await
}

/// Replace a saved rule (same id), validated.
#[tauri::command]
pub async fn update_cli_rule(
    rule: chatshell_agent_core::cli_rules::SavedRule,
) -> Result<chatshell_agent_core::cli_rules::SavedRule, String> {
    with_rule_store(move |store| store.update(&rule)).await
}

/// Remove a saved rule; `false` when it was already gone.
#[tauri::command]
pub async fn remove_cli_rule(id: String) -> Result<bool, String> {
    with_rule_store(move |store| store.remove(&id)).await
}

// ---------------------------------------------------------------------------
// Shell and its environment (core `shell_settings`)
// ---------------------------------------------------------------------------

use chatshell_agent_core::shell_settings::{self, EnvironmentView, ShellView};

fn env_store() -> Result<&'static chatshell_agent_core::shell_env::BashEnvStore, String> {
    crate::llm::permission::bash_env_store()
        .ok_or_else(|| "Bash environment store is not initialized".to_string())
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())
}

/// Current bash environment settings of this device.
#[tauri::command]
pub async fn get_bash_environment() -> Result<EnvironmentView, String> {
    let config = shell_settings::load_config(crate::llm::permission::bash_env_store())
        .map_err(|e| format!("{e:#}"))?;
    Ok(shell_settings::environment_view(&config))
}

/// Replace this device's passthrough list. Takes effect on the next bash
/// command (the session restarts with the new environment).
#[tauri::command]
pub async fn set_bash_environment(passthrough: Vec<String>) -> Result<EnvironmentView, String> {
    let saved = env_store()?
        .save(&passthrough)
        .map_err(|e| format!("{e:#}"))?;
    Ok(shell_settings::environment_view(&saved))
}

/// Change the environment mode and the capture options. New
/// sessions use them.
#[tauri::command]
pub async fn set_bash_environment_options(
    mode: chatshell_agent_core::shell_env::EnvMode,
    skip_startup_files: bool,
    vs_dev_shell: bool,
) -> Result<EnvironmentView, String> {
    let saved = shell_settings::set_environment_options(
        env_store()?,
        mode,
        skip_startup_files,
        vs_dev_shell,
    )
    .map_err(|e| format!("{e:#}"))?;
    Ok(shell_settings::environment_view(&saved))
}

fn shell_view() -> ShellView {
    let sandboxed = crate::llm::permission::sandbox_backend().is_some();
    shell_settings::shell_view(crate::llm::permission::bash_env_store(), sandboxed)
}

/// The resolved shell (name, version, path, sandboxed) and the choice.
#[tauri::command]
pub async fn get_shell_profile() -> Result<ShellView, String> {
    blocking(shell_view).await
}

/// Choose the bash tool's shell (Windows: the PowerShell edition or a
/// custom path). New sessions use it.
#[tauri::command]
pub async fn set_shell_choice(
    choice: chatshell_agent_core::shell_resolver::ShellChoice,
) -> Result<ShellView, String> {
    shell_settings::set_shell_choice(env_store()?, choice).map_err(|e| format!("{e:#}"))?;
    blocking(shell_view).await
}

/// Capture the login-shell (or PowerShell) environment again now.
#[tauri::command]
pub async fn refresh_bash_environment() -> Result<EnvironmentView, String> {
    blocking(|| shell_settings::refresh_environment(crate::llm::permission::bash_env_store()))
        .await?
        .map_err(|e| format!("{e:#}"))
}

/// Whether this machine can run bash inside the OS sandbox (`auto` mode
/// is offered only when it can).
#[derive(Debug, serde::Serialize)]
pub struct SandboxStatus {
    pub available: bool,
    /// `seatbelt`, `bubblewrap`, or `mxc`, when available.
    pub backend: Option<&'static str>,
}

#[tauri::command]
pub async fn get_sandbox_status() -> Result<SandboxStatus, String> {
    use chatshell_agent_core::sandbox::SandboxBackend;
    let backend = crate::llm::permission::sandbox_backend().map(|backend| match backend {
        SandboxBackend::Seatbelt => "seatbelt",
        SandboxBackend::Bubblewrap(_) => "bubblewrap",
        SandboxBackend::Mxc { .. } => "mxc",
    });
    Ok(SandboxStatus {
        available: backend.is_some(),
        backend,
    })
}

// ---------------------------------------------------------------------------
// Auto mode (permission v3)
// ---------------------------------------------------------------------------

/// How `auto` resolves for a model, for the mode ladder and Settings.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoReviewStatus {
    /// `judged` (classifier, zero prompts), `ask` (no eligible judge: the
    /// conversation runs in `ask`, jailed wherever a backend exists), or
    /// `unchecked` (the judge has not been probed this run; the first
    /// `auto` tool call that needs it does).
    pub resolution: &'static str,
    /// Why the classifier is not used, when it is not: the technical
    /// detail, for hover text and logs.
    pub reason: Option<String>,
    /// The same, as a stable cause the UI explains in plain words
    /// (`unauthorized`, `notFound`, `rateLimited`, `unreachable`,
    /// `rejected`, `outputBudget`, `noVerdict`, `cancelled`).
    pub cause: Option<&'static str>,
    /// The model that judges (`provider/model`).
    pub judge: Option<String>,
}

/// The conversation model to resolve against: an explicit model row (the
/// composer's selection), else the conversation's participant model.
async fn status_conversation_model(
    state: &AppState,
    model_db_id: Option<&str>,
    conversation_id: Option<&str>,
) -> Result<crate::commands::chat::aux_models::ConversationModel, String> {
    if let Some(model_db_id) = model_db_id {
        let model = state
            .db
            .get_model(model_db_id)
            .await
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Model not found".to_string())?;
        let provider = state
            .db
            .get_provider(&model.provider_id)
            .await
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Provider not found".to_string())?;
        return Ok(crate::commands::chat::aux_models::ConversationModel {
            provider_type: provider.provider_type,
            model_id: model.model_id,
            api_key: provider.api_key,
            base_url: provider.base_url,
            api_style: provider.api_style,
            supports_vision: None,
        });
    }
    let conversation_id =
        conversation_id.ok_or_else(|| "A model or conversation is required".to_string())?;
    let (provider_type, model_id, api_key, base_url, api_style) =
        crate::commands::chat::title::get_conversation_provider_info(state, conversation_id)
            .await?;
    Ok(crate::commands::chat::aux_models::ConversationModel {
        provider_type,
        model_id,
        api_key,
        base_url,
        api_style,
        supports_vision: None,
    })
}

/// How `auto` resolves for a model (AR-9, AR-19), from this run's cache.
/// Never probes: the judge is probed by an `auto` turn's first tool call
/// that needs it, so opening the app or switching models sends nothing to
/// the model. `recheck` (a model or classifier-model change) drops the
/// cached result, so the next `auto` turn probes again.
#[tauri::command]
pub async fn get_auto_review_status(
    state: State<'_, AppState>,
    model_db_id: Option<String>,
    conversation_id: Option<String>,
    recheck: Option<bool>,
) -> Result<AutoReviewStatus, String> {
    use chatshell_agent_core::judgment::engine::{
        AutoResolution, Eligibility, JudgeModel, resolve_auto,
    };
    let cache = state.session.gate().review().eligibility_cache();
    let conversation =
        status_conversation_model(&state, model_db_id.as_deref(), conversation_id.as_deref())
            .await?;
    let judge = crate::llm::auto_review::resolve_classifier_model(&state, &conversation).await;
    let key = judge.cache_key();
    if recheck == Some(true) {
        cache.invalidate(&key);
    }
    let Some(eligibility) = cache.get(&key) else {
        return Ok(AutoReviewStatus {
            resolution: "unchecked",
            reason: None,
            cause: None,
            judge: Some(judge.label()),
        });
    };
    let resolution = resolve_auto(Some(&eligibility));
    Ok(AutoReviewStatus {
        resolution: match resolution {
            AutoResolution::Judged => "judged",
            AutoResolution::Ask => "ask",
        },
        cause: match &eligibility {
            Eligibility::Eligible(_) => None,
            Eligibility::Ineligible { cause, .. } => Some(cause.as_str()),
        },
        reason: match eligibility {
            Eligibility::Eligible(_) => None,
            Eligibility::Ineligible { reason, .. } => Some(reason),
        },
        judge: Some(judge.label()),
    })
}

/// What the frontend needs to ask the model to retry a run-anyway action.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunAnywayTicket {
    pub tool_name: String,
    pub subject: String,
    /// The retry runs outside the sandbox (a `jail-denied` marker).
    pub unsandboxed: bool,
}

/// Run a denied action anyway (AR-17): arm a one-shot override for that
/// exact action — consumed by the model's retry in the next turn, never a
/// grant — and record the human override in the decision log. The
/// frontend then sends the retry request as a user message.
#[tauri::command]
pub async fn auto_review_run_anyway(
    state: State<'_, AppState>,
    conversation_id: String,
    decision_id: String,
) -> Result<RunAnywayTicket, String> {
    super::ensure_no_generation(&state, &conversation_id).await?;
    let action = state
        .session
        .gate()
        .arm_override(&conversation_id, &decision_id)
        .ok_or_else(|| "This action can no longer be run from here".to_string())?;
    if let Some(log) = crate::llm::auto_review::decision_log().cloned() {
        let id = decision_id.clone();
        match tokio::task::spawn_blocking(move || log.mark_override(&id)).await {
            Ok(Ok(_)) => {}
            Ok(Err(err)) => tracing::warn!("🛡️ [auto_review] Override not logged: {err:#}"),
            Err(err) => tracing::warn!("🛡️ [auto_review] Override log task failed: {err}"),
        }
    }
    tracing::info!(
        "🛡️ [auto_review] Run-anyway armed for {} {}",
        action.tool_name,
        action.subject
    );
    Ok(RunAnywayTicket {
        tool_name: action.tool_name,
        subject: action.subject,
        unsandboxed: action.unsandboxed,
    })
}

/// A persisted transcript marker (AR-16).
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoReviewMarker {
    pub decision_id: String,
    pub tool_call_id: Option<String>,
    /// `allowed`, `denied`, `failed`, or `jail_denied`.
    pub kind: &'static str,
    pub risk_level: Option<String>,
    pub user_authorization: Option<String>,
    pub rationale: Option<String>,
    /// How long the review took (none for sandbox blocks).
    pub duration_ms: Option<i64>,
    /// The user ran it anyway.
    pub overridden: bool,
}

/// This device's markers for a conversation (the decision log is
/// device-local, so other devices show none).
#[tauri::command]
pub async fn list_auto_review_markers(
    conversation_id: String,
) -> Result<Vec<AutoReviewMarker>, String> {
    let Some(log) = crate::llm::auto_review::decision_log().cloned() else {
        return Ok(Vec::new());
    };
    let records = tokio::task::spawn_blocking(move || log.list_for_conversation(&conversation_id))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))?;
    Ok(records.into_iter().filter_map(marker_from_record).collect())
}

fn marker_from_record(
    record: chatshell_agent_core::judgment::log::DecisionRecord,
) -> Option<AutoReviewMarker> {
    let kind = match record.outcome.as_str() {
        "allow" => "allowed",
        "deny" => "denied",
        "failed" => "failed",
        "jail_denied" => "jail_denied",
        _ => return None,
    };
    Some(AutoReviewMarker {
        overridden: record.overridden_at.is_some(),
        decision_id: record.id,
        tool_call_id: record.tool_call_id,
        kind,
        risk_level: record.risk_level,
        user_authorization: record.user_authorization,
        duration_ms: (kind != "jail_denied").then_some(record.duration_ms),
        rationale: match kind {
            // Failure rows hold the model-facing wording; markers show a
            // localized line instead.
            "failed" => None,
            _ => record.rationale,
        },
    })
}
