use super::AppState;
use crate::llm::capabilities::{CapabilitiesCacheInfo, MODELS_DEV_URL, ModelCapabilities};
use chatshell_agent_core::reasoning_level::{self, ReasoningLevel};
use tauri::Manager as _;
use tauri::State;

#[tauri::command]
pub async fn get_model_capabilities(
    state: State<'_, AppState>,
    provider_type: String,
    model_id: String,
) -> Result<ModelCapabilities, String> {
    Ok(state.capabilities_cache.resolve(&provider_type, &model_id))
}

/// The reasoning levels `model_id` takes on `provider_type` (with the
/// provider's `api_style` pick), least reasoning first. Empty when the
/// provider has no known reasoning control, or models.dev lists the model
/// as not reasoning; an unlisted model gets its wire's levels.
#[tauri::command]
pub async fn get_reasoning_levels(
    state: State<'_, AppState>,
    provider_type: String,
    api_style: Option<String>,
    model_id: String,
) -> Result<Vec<ReasoningLevel>, String> {
    let reasons = state
        .capabilities_cache
        .resolve(&provider_type, &model_id)
        .supports_reasoning;
    if reasons == Some(false) {
        return Ok(Vec::new());
    }
    let wire = reasoning_level::reasoning_wire(&provider_type, api_style.as_deref());
    Ok(reasoning_level::supported_levels(wire, &model_id))
}

#[tauri::command]
pub async fn get_capabilities_cache_info(
    state: State<'_, AppState>,
) -> Result<CapabilitiesCacheInfo, String> {
    Ok(state.capabilities_cache.info())
}

#[tauri::command]
pub async fn refresh_capabilities_cache(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<usize, String> {
    let persist_path = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {}", e))?
        .join("models_dev.json");
    let count = state
        .capabilities_cache
        .refresh_from_url(MODELS_DEV_URL, &persist_path)
        .await
        .map_err(|e| format!("Failed to refresh capabilities: {}", e))?;
    tracing::info!(
        "Refreshed model capabilities cache: {} entries loaded from {} (persisted to {})",
        count,
        MODELS_DEV_URL,
        persist_path.display()
    );
    Ok(count)
}
