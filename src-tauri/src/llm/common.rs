use crate::llm::{FileData, ImageData};

/// A user turn's content, built by the core the way every app builds it:
/// the text, the attached documents as text, then the images.
pub fn build_user_content(
    text: &str,
    images: &[ImageData],
    files: &[FileData],
) -> Vec<rig::message::UserContent> {
    let images: Vec<_> = images
        .iter()
        .map(|image| chatshell_agent_core::ChatMessageImage {
            base64: image.base64.clone(),
            media_type: image.media_type.clone(),
        })
        .collect();
    let documents: Vec<_> = files
        .iter()
        .map(|file| chatshell_agent_core::ChatMessageDocument {
            name: file.name.clone(),
            content: file.content.clone(),
            media_type: file.media_type.clone(),
        })
        .collect();
    chatshell_agent_core::user_content(text, &images, &documents)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chatshell_agent_core::format_model_display_name;

    // Regression guard: PDF attachments carry extracted text, so they must
    // convert for OpenAI chat completions instead of tripping rig's
    // "PDF documents must be base64-encoded" conversion error.
    #[test]
    fn pdf_attachment_serializes_as_text_for_chat_completions() {
        let files = vec![FileData {
            name: "report.pdf".to_string(),
            content: "Extracted PDF text".to_string(),
            media_type: "application/pdf".to_string(),
            bytes: None,
        }];

        let content = build_user_content("Summarize", &[], &files);
        let messages =
            crate::llm::test_support::chat_completions_messages(vec![std::sync::Arc::new(
                rig::completion::Message::User { content },
            )]);
        let wire = serde_json::to_string(&messages).unwrap();

        assert!(wire.contains("Extracted PDF text"), "wire: {wire}");
        assert!(wire.contains("report.pdf"), "wire: {wire}");
        assert!(!wire.contains("\"type\":\"file\""), "wire: {wire}");
    }

    #[test]
    fn test_format_model_display_name_simple() {
        assert_eq!(format_model_display_name("gpt-4"), "GPT 4");
        assert_eq!(format_model_display_name("gpt-4o-mini"), "GPT 4o Mini");
        assert_eq!(format_model_display_name("claude-3-opus"), "Claude 3 Opus");
    }

    #[test]
    fn test_format_model_display_name_with_version() {
        assert_eq!(format_model_display_name("gpt-3.5-turbo"), "GPT 3.5 Turbo");
        assert_eq!(
            format_model_display_name("gpt-4.1-preview"),
            "GPT 4.1 Preview"
        );
    }

    #[test]
    fn test_format_model_display_name_with_colon() {
        // Note: The function only splits digits when the part starts with a digit
        // "gemma3" starts with 'g' so it becomes "Gemma3", not "Gemma 3"
        assert_eq!(format_model_display_name("gemma3:4b"), "Gemma3 4B");
        assert_eq!(format_model_display_name("llama2:7b"), "Llama2 7B");
        assert_eq!(
            format_model_display_name("mistral:latest"),
            "Mistral LATEST"
        );
    }

    #[test]
    fn test_format_model_display_name_acronyms() {
        assert_eq!(format_model_display_name("gpt-4o"), "GPT 4o");
        assert_eq!(format_model_display_name("oss-model"), "OSS Model");
    }

    #[test]
    fn test_format_model_display_name_mixed_numbers() {
        // Note: The function only adds space before digits when the part starts with a digit
        // Parts like "gemma3" start with a letter, so they just get capitalized
        assert_eq!(format_model_display_name("gemma3"), "Gemma3");
        assert_eq!(format_model_display_name("llama2-chat"), "Llama2 Chat");
        // Parts that start with digits get processed
        assert_eq!(format_model_display_name("3b-model"), "3b Model");
    }
}
