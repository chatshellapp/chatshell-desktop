use super::AppState;
use crate::models::{FetchResult, SearchResultItem};
use tauri::State;

// ==========================================================================
// CATEGORY 2: CONTEXT ENRICHMENTS (system-fetched content)
// ==========================================================================

#[tauri::command]
pub async fn get_search_result_items(
    state: State<'_, AppState>,
    search_result_id: String,
) -> Result<Vec<SearchResultItem>, String> {
    state
        .db
        .get_search_result_items(&search_result_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_fetch_results_by_message(
    state: State<'_, AppState>,
    message_id: String,
) -> Result<Vec<FetchResult>, String> {
    state
        .db
        .get_fetch_results_by_message(&message_id)
        .await
        .map_err(|e| e.to_string())
}
