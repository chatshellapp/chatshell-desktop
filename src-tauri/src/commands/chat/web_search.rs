//! Web search commands

use crate::web_search::SearchProvider;
use ts_rs::TS;

/// Get the list of available search providers
#[tauri::command]
pub async fn get_search_providers() -> Result<Vec<SearchProviderInfo>, String> {
    let default = SearchProvider::region_default();
    Ok(SearchProvider::all()
        .into_iter()
        .map(|p| SearchProviderInfo {
            id: p.id().to_string(),
            name: p.display_name().to_string(),
            is_default: p == default,
        })
        .collect())
}

/// Search provider information for frontend
#[derive(serde::Serialize, TS)]
#[ts(export)]
pub struct SearchProviderInfo {
    pub id: String,
    pub name: String,
    /// True on the engine used when the user has not chosen one (region
    /// default: Bing in mainland-China timezones, DuckDuckGo elsewhere).
    pub is_default: bool,
}
