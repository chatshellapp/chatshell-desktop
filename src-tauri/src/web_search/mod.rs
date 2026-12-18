//! Web search on desktop: core's `web_search_chain` with this app's
//! browsers.
//!
//! Engines (DuckDuckGo, the default; Yahoo; Bing, the default in
//! mainland-China timezones), results URLs, parsing, engine fallback and
//! the plain-HTTP first tier are core's, shared with the mobile apps.
//! Desktop supplies the page tiers tried after HTTP, in order: Obscura when
//! the binary is installed, the system WebView, then headless Chrome. An
//! engine that does not answer the plain-HTTP request in time is
//! unreachable, so its browser tiers are skipped.

mod browser;

use chatshell_agent_core::web_search_chain::SearchOptions;

pub use chatshell_agent_core::store::search_provider::SearchProvider;

fn options(max_results: usize) -> SearchOptions {
    SearchOptions {
        max_results,
        http_first: true,
        ..SearchOptions::default()
    }
}

/// The `web_search` tool for an agent turn: core's tool over this app's
/// page tiers, starting from the user's engine.
pub fn agent_tool(provider: SearchProvider) -> chatshell_agent_core::tools::web::WebSearchTool {
    chatshell_agent_core::tools::web::WebSearchTool::with_tiers(
        provider.into(),
        options(chatshell_agent_core::tools::web::DEFAULT_SEARCH_RESULTS),
        browser::page_tiers(),
    )
}
