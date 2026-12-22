use super::AppState;
use crate::models::{CreateProviderRequest, Provider};
use tauri::State;

#[tauri::command]
pub async fn create_provider(
    state: State<'_, AppState>,
    req: CreateProviderRequest,
) -> Result<Provider, String> {
    state
        .db
        .create_provider(req)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_providers(state: State<'_, AppState>) -> Result<Vec<Provider>, String> {
    state.db.list_providers().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn update_provider(
    state: State<'_, AppState>,
    id: String,
    req: CreateProviderRequest,
) -> Result<Provider, String> {
    state
        .db
        .update_provider(&id, req)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_provider(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state
        .db
        .delete_provider(&id)
        .await
        .map_err(|e| e.to_string())
}

/// Look for running local model servers (Ollama, LM Studio, llama.cpp)
/// again and add what they offer; onboarding's "Check again".
#[tauri::command]
pub async fn detect_local_model_servers(state: State<'_, AppState>) -> Result<(), String> {
    state
        .db
        .detect_local_model_servers()
        .await
        .map_err(|e| e.to_string())
}
