//! Desktop's handle on the shared store (`chatshell_agent_core::store`,
//! ADR 13): the store opens after the desktop has installed the key that
//! seals secrets (OS keychain), and desktop keeps its seed data and the
//! key-repair pass.

mod key_repair;
mod seed;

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
    use chatshell_agent_core::store::{models, skill_file::SkillFile};
    use ts_rs::TS;

    /// The store's models are defined in core; the frontend's generated
    /// types (`src/types/generated`, `TS_RS_EXPORT_DIR`) come from here.
    #[test]
    fn export_store_models() {
        let config = ts_rs::Config::from_env();
        let results = [
            SkillFile::export_all(&config),
            models::Message::export_all(&config),
            models::CreateMessageRequest::export_all(&config),
            models::SiblingGroup::export_all(&config),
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
        ];
        for result in results {
            result.expect("export TypeScript bindings");
        }
    }
}
