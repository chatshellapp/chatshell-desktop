use super::AppState;
use crate::blob_sync;
use crate::models::BlobFetchStatus;
use tauri::Manager as _;
use tauri::State;

// ==========================================================================
// CATEGORY 1: USER ATTACHMENTS (user-provided files)
// ==========================================================================

/// Fetch-on-open blob pass (plan §5): materialize the attachment bytes this
/// conversation references, newest-first, within the fetch budget. Returns a
/// status per content hash so the UI can render missing/downloading/gone
/// placeholders and stop retrying gone entries until the next merge.
#[tauri::command]
pub async fn fetch_conversation_blobs(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<Vec<BlobFetchStatus>, String> {
    let (cloud_dir, keys) = {
        let guard = state
            .sync_engine
            .lock()
            .map_err(|_| "sync engine poisoned".to_string())?;
        match guard.as_ref() {
            Some(engine) => (
                Some(engine.cloud_dir().to_path_buf()),
                engine.crypto().map(|c| *c.current_key()),
            ),
            None => (None, None),
        }
    };
    let Some(cloud_dir) = cloud_dir else {
        // Sync disabled: every local row is already materialized by
        // construction, nothing to fetch.
        return Ok(Vec::new());
    };
    let Some(keys) = keys else {
        // Engine without crypto state (debug staging): nothing decryptable
        // to fetch.
        return Ok(Vec::new());
    };
    let attach_dir = crate::storage::get_attachments_dir(&app).map_err(|e| e.to_string())?;
    let outcome = blob_sync::fetch_conversation_blobs(
        &state.db,
        &cloud_dir,
        &attach_dir,
        &conversation_id,
        &keys,
    )
    .await
    .map_err(|e| e.to_string())?;
    if outcome.needs_unlock {
        let app_data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        crate::sync_crypto_state::content_keys(&app_data_dir).enter_needs_unlock();
        use tauri::Emitter;
        if let Err(err) = app.emit("sync-locked", ()) {
            tracing::warn!("Failed to emit sync-locked: {err}");
        }
    }
    Ok(outcome.statuses)
}
