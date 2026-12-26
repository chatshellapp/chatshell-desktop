//! Desktop's handle on the shared store (`chatshell_agent_core::store`,
//! ADR 13): the store opens after the desktop has installed the key that
//! seals secrets (OS keychain), and desktop keeps the key-repair pass.
//! First-launch seeding is the core store's `seed_default_data`.

mod key_repair;

pub use chatshell_agent_core::store::*;

use anyhow::Result;
use std::ops::Deref;

/// The shared store, opened by the desktop.
#[derive(Clone)]
pub struct Database(chatshell_agent_core::store::Database);

impl Database {
    pub async fn new(db_path: &str) -> Result<Self> {
        // Secrets are sealed with the keychain key: install it first. Falls
        // back to an ephemeral key when keychain access is denied.
        crate::crypto::init_encryption_key();
        Ok(Self(
            chatshell_agent_core::store::Database::new(db_path).await?,
        ))
    }
}

impl Deref for Database {
    type Target = chatshell_agent_core::store::Database;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

#[cfg(test)]
mod ts_bindings {
    use chatshell_agent_core::cli_rules::SavedRule;
    use chatshell_agent_core::conversation::run_ending::RunEnding;
    use chatshell_agent_core::model_capabilities::{CapabilitiesCacheInfo, ModelCapabilities};
    use chatshell_agent_core::store::{models, skill_file::SkillFile};
    use ts_rs::TS;

    /// The store's models (and the run endings and saved command rules the
    /// frontend shows) are defined in core; the frontend's generated
    /// types (`src/types/generated`, `TS_RS_EXPORT_DIR`) come from here.
    #[test]
    fn export_bindings_store_models() {
        let config = ts_rs::Config::from_env();
        let results = [
            SkillFile::export_all(&config),
            models::Message::export_all(&config),
            models::CreateMessageRequest::export_all(&config),
            models::SiblingGroup::export_all(&config),
            models::ReplySender::export_all(&config),
            models::MessageResources::export_all(&config),
            models::Setting::export_all(&config),
            models::TranslationHistoryEntry::export_all(&config),
            models::CreateTranslationHistoryRequest::export_all(&config),
            models::Conversation::export_all(&config),
            models::CreateConversationRequest::export_all(&config),
            models::ConversationParticipant::export_all(&config),
            models::CreateConversationParticipantRequest::export_all(&config),
            models::ParticipantSummary::export_all(&config),
            models::Assistant::export_all(&config),
            models::CreateAssistantRequest::export_all(&config),
            models::Provider::export_all(&config),
            models::CreateProviderRequest::export_all(&config),
            models::Skill::export_all(&config),
            models::CreateSkillRequest::export_all(&config),
            models::User::export_all(&config),
            models::CreateUserRequest::export_all(&config),
            models::Tool::export_all(&config),
            models::CreateToolRequest::export_all(&config),
            models::McpTransportType::export_all(&config),
            models::McpAuthType::export_all(&config),
            models::OAuthMetadata::export_all(&config),
            models::McpConfig::export_all(&config),
            models::ModelParameterPreset::export_all(&config),
            models::CreateModelParameterPresetRequest::export_all(&config),
            models::UpdateModelParameterPresetRequest::export_all(&config),
            models::Prompt::export_all(&config),
            models::CreatePromptRequest::export_all(&config),
            models::ThinkingStep::export_all(&config),
            models::CreateThinkingStepRequest::export_all(&config),
            models::SearchDecision::export_all(&config),
            models::CreateSearchDecisionRequest::export_all(&config),
            models::ToolCall::export_all(&config),
            models::CreateToolCallRequest::export_all(&config),
            models::CodeExecution::export_all(&config),
            models::CreateCodeExecutionRequest::export_all(&config),
            models::ContentBlock::export_all(&config),
            models::CreateContentBlockRequest::export_all(&config),
            models::StepType::export_all(&config),
            models::ProcessStep::export_all(&config),
            models::PromptMode::export_all(&config),
            models::PermissionMode::export_all(&config),
            models::ModelParameterOverrides::export_all(&config),
            models::ConversationSettings::export_all(&config),
            models::UpdateConversationSettingsRequest::export_all(&config),
            models::MessageSearchResult::export_all(&config),
            models::ConversationSearchResult::export_all(&config),
            models::SearchResults::export_all(&config),
            models::Model::export_all(&config),
            models::CreateModelRequest::export_all(&config),
            models::ModelParameters::export_all(&config),
            models::SearchResult::export_all(&config),
            models::CreateSearchResultRequest::export_all(&config),
            models::SearchResultItem::export_all(&config),
            models::FetchResult::export_all(&config),
            models::CreateFetchResultRequest::export_all(&config),
            models::ContextType::export_all(&config),
            models::ContextEnrichment::export_all(&config),
            models::FileAttachment::export_all(&config),
            models::CreateFileAttachmentRequest::export_all(&config),
            models::BlobFetchStatus::export_all(&config),
            models::UserAttachment::export_all(&config),
            ModelCapabilities::export_all(&config),
            CapabilitiesCacheInfo::export_all(&config),
            RunEnding::export_all(&config),
            SavedRule::export_all(&config),
        ];
        for result in results {
            result.expect("export TypeScript bindings");
        }
    }
}

#[cfg(test)]
mod upgrade_from_released {
    use super::*;

    /// A database written by the released v0.14.0 (tests/fixtures; made by
    /// running v0.14.0's own store code once) opens with this build, and
    /// everything in it reads back: released desktop data must survive.
    #[tokio::test]
    async fn a_v0_14_0_database_opens_with_its_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("data.db");
        std::fs::copy(
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/fixtures/desktop-v0.14.0.db"
            ),
            &path,
        )
        .unwrap();

        let db = Database::new(path.to_str().unwrap()).await.unwrap();

        let conversations = db.list_conversations().await.unwrap();
        let conversation = conversations
            .iter()
            .find(|c| c.title == "Kyoto trip")
            .expect("the conversation");
        let messages = db
            .list_messages_by_conversation(&conversation.id, None, None)
            .await
            .unwrap();
        assert_eq!(
            messages
                .iter()
                .map(|m| m.content.as_str())
                .collect::<Vec<_>>(),
            ["plan the Kyoto itinerary", "Here is a three-day plan."]
        );
        let reply = &messages[1];
        assert_eq!(reply.tokens, Some(42));

        let steps = db.message_steps(&reply.id).await.unwrap();
        assert_eq!(steps.tool_calls.len(), 1);
        assert_eq!(steps.tool_calls[0].id, "call_8f2a9c1d7b");
        assert_eq!(
            steps.tool_calls[0].tool_output.as_deref(),
            Some("Kinkaku-ji, Fushimi Inari")
        );
        assert_eq!(steps.thinking[0].content, "Consider temples first.");
        assert_eq!(steps.content_blocks[0].content, "Let me look that up.");

        let settings = db
            .get_conversation_settings(&conversation.id)
            .await
            .unwrap();
        assert!(settings.selected_system_prompt_id.is_some());
        assert!(
            db.list_prompts()
                .await
                .unwrap()
                .iter()
                .any(|p| p.name == "Brief")
        );
        assert!(
            db.list_assistants()
                .await
                .unwrap()
                .iter()
                .any(|a| a.name == "Shipper" && a.system_prompt == "You ship software.")
        );
        let providers = db.list_providers().await.unwrap();
        assert!(providers.iter().any(|p| p.name == "OpenAI"));
        assert!(
            db.list_models()
                .await
                .unwrap()
                .iter()
                .any(|m| m.model_id == "gpt-4o")
        );
        assert_eq!(
            db.get_setting("theme").await.unwrap().as_deref(),
            Some("dark")
        );

        // The released search index still finds old messages.
        let hits = db.search_message_rows("Kyoto", 10, 0).await.unwrap();
        assert!(!hits.is_empty());

        // A new turn writes on top of the released data.
        let next = db
            .create_message(crate::models::CreateMessageRequest {
                conversation_id: Some(conversation.id.clone()),
                parent_id: None,
                sender_type: "user".into(),
                sender_id: None,
                content: "and day four?".into(),
                tokens: None,
            })
            .await
            .unwrap();
        assert_eq!(next.parent_id.as_deref(), Some(reply.id.as_str()));
    }
}
