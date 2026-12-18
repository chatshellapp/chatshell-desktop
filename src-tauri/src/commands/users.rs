use super::AppState;
use crate::models::User;
use tauri::State;

#[tauri::command]
pub async fn get_self_user(state: State<'_, AppState>) -> Result<Option<User>, String> {
    state.db.get_self_user().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_users(state: State<'_, AppState>) -> Result<Vec<User>, String> {
    state.db.list_users().await.map_err(|e| e.to_string())
}
