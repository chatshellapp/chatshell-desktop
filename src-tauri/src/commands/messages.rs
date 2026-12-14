use super::AppState;
use crate::models::{CreateMessageRequest, Message, ReplySender, SiblingGroup};
use tauri::State;
#[tauri::command]
pub async fn create_message(
    state: State<'_, AppState>,
    req: CreateMessageRequest,
) -> Result<Message, String> {
    state
        .db
        .create_message(req)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_messages_by_conversation(
    state: State<'_, AppState>,
    conversation_id: String,
    limit: Option<i64>,
    before_created_at: Option<String>,
    before_id: Option<String>,
) -> Result<Vec<Message>, String> {
    let before = match (before_created_at, before_id) {
        (Some(created_at), Some(id)) => Some((created_at, id)),
        (None, None) => None,
        _ => return Err("before_created_at and before_id must be passed together".into()),
    };
    let before = before.as_ref().map(|(ca, id)| (ca.as_str(), id.as_str()));
    let messages = state
        .db
        .list_messages_by_conversation(&conversation_id, limit, before)
        .await
        .map_err(|e| e.to_string())?;
    Ok(without_streaming_replies(&state, messages).await)
}

/// `messages` without the replies still streaming: the frontend shows
/// those from the stream until `chat-complete` delivers them saved.
pub(crate) async fn without_streaming_replies(
    state: &AppState,
    mut messages: Vec<Message>,
) -> Vec<Message> {
    let streaming = state.streaming_replies.read().await;
    if !streaming.is_empty() {
        messages.retain(|message| !streaming.contains(&message.id));
    }
    messages
}

#[tauri::command]
pub async fn clear_messages_by_conversation(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<(), String> {
    state
        .db
        .delete_messages_in_conversation(&conversation_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_messages_from(
    state: State<'_, AppState>,
    conversation_id: String,
    message_id: String,
) -> Result<(), String> {
    super::ensure_no_generation(&state, &conversation_id).await?;

    state
        .db
        .delete_messages_from(&conversation_id, &message_id)
        .await
        .map_err(|e| e.to_string())
}

/// Switch the conversation's active branch to the one containing
/// `message_id` (lands on that branch's newest leaf). Refused while a
/// generation is running for the conversation.
#[tauri::command]
pub async fn set_active_message(
    state: State<'_, AppState>,
    conversation_id: String,
    message_id: String,
) -> Result<Message, String> {
    super::ensure_no_generation(&state, &conversation_id).await?;
    state
        .db
        .set_active_message(&conversation_id, &message_id)
        .await
        .map_err(|e| e.to_string())
}

/// Sibling variant groups (resend/regenerate alternates) for the branch
/// navigator: one entry per parent with more than one live child.
#[tauri::command]
pub async fn get_sibling_groups(
    state: State<'_, AppState>,
    conversation_id: String,
) -> Result<Vec<SiblingGroup>, String> {
    let mut groups = state
        .db
        .get_sibling_groups(&conversation_id)
        .await
        .map_err(|e| e.to_string())?;
    // A streaming reply joins its siblings once it is saved.
    let streaming = state.streaming_replies.read().await;
    if !streaming.is_empty() {
        for group in &mut groups {
            group.message_ids.retain(|id| !streaming.contains(id));
        }
        groups.retain(|group| group.message_ids.len() > 1);
    }
    Ok(groups)
}

/// Models and assistants that wrote AI replies, newest first: the default
/// model of a new conversation is the first one that is still usable.
#[tauri::command]
pub async fn list_recent_reply_senders(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<ReplySender>, String> {
    state
        .db
        .recent_reply_senders(limit.unwrap_or(10))
        .await
        .map_err(|e| e.to_string())
}
