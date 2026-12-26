use chatshell_agent_core::language_detect::{self, LanguageDetection};
use chatshell_agent_core::translation;

/// Detects the dominant language of translation input. Runs locally; no
/// network or model involved.
#[tauri::command]
pub fn detect_language(text: String) -> LanguageDetection {
    language_detect::detect_language(&text)
}

/// Request fields that reduce a translation model's reasoning, most
/// reducing first, for the provider's wire. The translation sends one as
/// the request's additional parameters and moves to the next when the
/// provider rejects it (see [`translation_rejects_reasoning_control`]).
#[tauri::command]
pub fn translation_reasoning_controls(
    provider_type: String,
    api_style: Option<String>,
) -> Vec<serde_json::Value> {
    translation::reasoning_controls(&provider_type, api_style.as_deref())
}

/// Whether a translation that failed with `error` before any output was
/// refused for a request field, so the next reasoning control is worth
/// trying.
#[tauri::command]
pub fn translation_rejects_reasoning_control(error: String) -> bool {
    translation::rejects_reasoning_control(&error)
}

/// The translation system prompt (core `translation::system_prompt`);
/// `format_markdown` adds the rules that turn list- and table-like text
/// into standard Markdown.
#[tauri::command]
pub fn translation_system_prompt(source: String, target: String, format_markdown: bool) -> String {
    translation::system_prompt(&source, &target, format_markdown)
}

/// The "Continue in chat" conversation's system prompt and title.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationContinuation {
    pub system_prompt: String,
    pub title: String,
}

/// The system prompt and title of the conversation "Continue in chat"
/// opens from a translation of `input`.
#[tauri::command]
pub fn translation_continuation(
    source: String,
    target: String,
    input: String,
) -> TranslationContinuation {
    TranslationContinuation {
        system_prompt: translation::continuation_prompt(&source, &target),
        title: translation::continuation_title(&source, &target, &input),
    }
}
