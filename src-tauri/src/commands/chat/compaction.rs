//! Post-turn compaction for desktop: resolves the conversation's model and
//! the aux summarizer, then runs the core trigger
//! (`chatshell_agent_core::compaction::runner`), which estimates the
//! context from the store and records a snapcompact archive or a soft
//! summary. The request history's boundary message is built in core
//! (`request_history`); the snapcompact evals convert frame images to this
//! host's image type here.

use anyhow::Result;
use chatshell_agent_core::compaction::runner::{self, CompactionModel};

#[cfg(test)]
pub use chatshell_agent_core::compaction::runner::summary_message_text;

use super::AppState;
use super::aux_models;
use super::title::get_conversation_provider_info;
use crate::llm::{self, ChatMessage};

/// Fire-and-forget post-turn compaction check (mirrors the title-generation
/// spawn): when the context crossed the threshold, the core records a
/// compaction row.
pub async fn run_post_turn_compaction(state: &AppState, conversation_id: &str) {
    if let Err(error) = run_post_turn_compaction_inner(state, conversation_id).await {
        tracing::warn!("📦 [compaction] skipped for {}: {}", conversation_id, error);
    }
}

async fn run_post_turn_compaction_inner(state: &AppState, conversation_id: &str) -> Result<()> {
    let (provider, model, api_key, base_url, api_style) =
        get_conversation_provider_info(state, conversation_id)
            .await
            .map_err(anyhow::Error::msg)?;
    let capabilities = state.capabilities_cache.resolve(&provider, &model);

    // Soft summaries go to the lightweight aux model when configured
    // (summary work does not need the conversation's main model).
    let conversation = aux_models::ConversationModel {
        provider_type: provider.clone(),
        model_id: model.clone(),
        api_key,
        base_url,
        api_style,
        supports_vision: capabilities.supports_vision,
    };
    let aux = aux_models::resolve_aux_tiny(state, &conversation).await;
    let summarize: runner::Summarizer = Box::new(move |system, user| {
        Box::pin(async move {
            let message = |role: &str, content: String| ChatMessage {
                role: role.to_string(),
                content,
                images: vec![],
                files: vec![],
                tool_calls: vec![],
                tool_call_id: None,
                tool_result_call_id: None,
                reasoning_content: None,
            };
            let response = llm::call_provider(
                &aux.provider_type,
                aux.model_id,
                vec![message("system", system), message("user", user)],
                aux.api_key,
                aux.base_url,
                aux.api_style,
            )
            .await?;
            Ok(response.content)
        })
    });

    runner::compact_if_needed(
        &state.db,
        conversation_id,
        &CompactionModel {
            provider_type: provider,
            context_window: capabilities.max_context_length.map(|value| value as usize),
            supports_vision: capabilities.supports_vision == Some(true),
        },
        summarize,
    )
    .await?;
    Ok(())
}

/// Frame images for the summary message (snapcompact archives).
#[cfg(test)]
pub fn archive_images(
    archive: &chatshell_agent_core::snapcompact::SnapcompactArchive,
) -> Vec<crate::llm::ImageData> {
    archive
        .frames
        .iter()
        .map(|frame| crate::llm::ImageData {
            base64: frame.png_base64.clone(),
            media_type: "image/png".to_string(),
        })
        .collect()
}
