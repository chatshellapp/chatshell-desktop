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
