//! Auxiliary model resolution: desktop's adapter over core `aux_models`,
//! which decides which settings count and how each role falls back
//! (`aux_tiny_model_id`, `aux_vision_model_id`, `auto_review_model_id`).
//! This module turns the chosen rows into callable models.
//!
//! Resolution never fails hard: callers receive a usable model (tiny) or
//! `None` (vision), and degrade to their existing behavior on `None`.

use chatshell_agent_core::aux_models::{self as core_aux, AuxChoice, AuxRole};

use super::AppState;

/// A fully resolved model, ready for a one-shot provider call.
#[derive(Debug, Clone)]
pub(crate) struct AuxModel {
    pub provider_type: String,
    pub model_id: String,
    pub api_key: Option<String>,
    pub base_url: Option<String>,
    pub api_style: Option<String>,
}

/// The conversation's active model, used as the resolution fallback.
#[derive(Debug, Clone)]
pub(crate) struct ConversationModel {
    pub provider_type: String,
    pub model_id: String,
    pub api_key: Option<String>,
    pub base_url: Option<String>,
    pub api_style: Option<String>,
    /// `None` means unknown (treated optimistically as vision-capable,
    /// matching the capabilities convention).
    pub supports_vision: Option<bool>,
}

impl ConversationModel {
    fn as_aux(&self) -> AuxModel {
        AuxModel {
            provider_type: self.provider_type.clone(),
            model_id: self.model_id.clone(),
            api_key: self.api_key.clone(),
            base_url: self.base_url.clone(),
            api_style: self.api_style.clone(),
        }
    }
}

impl From<AuxChoice> for AuxModel {
    fn from(choice: AuxChoice) -> Self {
        AuxModel {
            provider_type: choice.provider.provider_type,
            model_id: choice.model.model_id,
            api_key: choice.provider.api_key,
            base_url: choice.provider.base_url,
            api_style: choice.provider.api_style,
        }
    }
}

/// The model `role`'s setting names, when it is still usable (core
/// `aux_models::configured`: a live model of an enabled provider). `None`
/// when unset or stale; callers fall back.
pub(crate) async fn model_for_role(state: &AppState, role: AuxRole) -> Option<AuxModel> {
    core_aux::configured(&state.db, role).await.map(Into::into)
}

/// Resolve the lightweight aux model. Always returns something: the
/// configured model when valid, else the conversation model.
pub(crate) async fn resolve_aux_tiny(
    state: &AppState,
    conversation: &ConversationModel,
) -> AuxModel {
    let configured = model_for_role(state, AuxRole::Tiny).await;
    let configured_any = configured.is_some();
    let aux = core_aux::pick(AuxRole::Tiny, configured, conversation.as_aux(), None)
        .unwrap_or_else(|| conversation.as_aux());
    tracing::info!(
        "🪶 [aux_model] tiny: {} {} / {}",
        if configured_any {
            "configured"
        } else {
            "conversation model"
        },
        aux.provider_type,
        aux.model_id
    );
    aux
}

/// Resolve the vision aux model (core `aux_models::pick`): configured
/// setting, else the conversation model when it accepts image input, else
/// `None`, which makes the input gate ask for a configured vision model.
pub(crate) async fn resolve_aux_vision(
    state: &AppState,
    conversation: &ConversationModel,
) -> Option<AuxModel> {
    let configured = model_for_role(state, AuxRole::Vision).await;
    let aux = core_aux::pick(
        AuxRole::Vision,
        configured,
        conversation.as_aux(),
        conversation.supports_vision,
    );
    match &aux {
        Some(aux) => tracing::info!(
            "👁️ [aux_model] vision: {} / {}",
            aux.provider_type,
            aux.model_id
        ),
        None => tracing::info!("👁️ [aux_model] vision: no vision-capable model configured"),
    }
    aux
}

/// Frontend-facing probe: can a vision fallback serve a text-only main
/// model? True only when the user explicitly configured `aux_vision_model_id`
/// to a resolvable model — no scan, matching [`resolve_aux_vision`]. When
/// this is false the input gate stays closed and points at the settings.
#[derive(Debug, serde::Serialize)]
pub struct VisionFallbackStatus {
    pub available: bool,
    pub provider_type: Option<String>,
    pub model_id: Option<String>,
}

#[tauri::command]
pub async fn get_vision_fallback_status(
    state: tauri::State<'_, AppState>,
) -> Result<VisionFallbackStatus, String> {
    let aux = model_for_role(&state, AuxRole::Vision).await;
    Ok(match aux {
        Some(aux) => VisionFallbackStatus {
            available: true,
            provider_type: Some(aux.provider_type),
            model_id: Some(aux.model_id),
        },
        None => VisionFallbackStatus {
            available: false,
            provider_type: None,
            model_id: None,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conversation_model_fallback_shape() {
        // The fallback clone must carry every call field.
        let conversation = ConversationModel {
            provider_type: "openai".into(),
            model_id: "gpt-test".into(),
            api_key: Some("key".into()),
            base_url: Some("https://example.invalid".into()),
            api_style: Some("openai".into()),
            supports_vision: Some(true),
        };
        let aux = conversation.as_aux();
        assert_eq!(aux.provider_type, "openai");
        assert_eq!(aux.model_id, "gpt-test");
        assert_eq!(aux.api_key.as_deref(), Some("key"));
    }
}
