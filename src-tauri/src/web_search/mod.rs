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
mod types;
mod utils;

use anyhow::Result;
use chatshell_agent_core::web_search_chain::{
    self as chain, ResultsPageLoader, SearchEngine, SearchError, SearchOptions,
};
use chrono::Utc;

pub use types::{SearchProvider, SearchResultItem, WebSearchResponse};
pub use utils::extract_search_keywords;

fn options(max_results: usize) -> SearchOptions {
    SearchOptions {
        max_results,
        http_first: true,
        ..SearchOptions::default()
    }
}

fn response(
    query: &str,
    provider: SearchProvider,
    results: Vec<chatshell_agent_core::SearchResult>,
) -> WebSearchResponse {
    let results: Vec<SearchResultItem> = results
        .into_iter()
        .map(|r| SearchResultItem {
            title: r.title,
            url: r.url,
            snippet: r.snippet,
        })
        .collect();
    WebSearchResponse {
        query: query.to_string(),
        total_results: results.len(),
        results,
        searched_at: Utc::now().to_rfc3339(),
        provider,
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

/// Search one engine, without falling back to another.
pub async fn search(
    provider: SearchProvider,
    query: &str,
    max_results: usize,
) -> Result<WebSearchResponse> {
    let tiers = browser::page_tiers();
    let loaders: Vec<&dyn ResultsPageLoader> = tiers.iter().map(|t| t.as_ref()).collect();
    let results =
        chain::search_engine_with_tiers(provider.into(), query, &options(max_results), &loaders)
            .await
            .map_err(anyhow::Error::msg)?;
    Ok(response(query, provider, results))
}

/// Result of a search that may have degraded to another engine.
#[derive(Debug, Clone)]
pub struct SearchWithFallback {
    /// The response that won — the first provider returning at least one
    /// result, or the last one that came back empty when every engine did.
    pub response: WebSearchResponse,
    /// Attempts before the winner: `(provider, reason)`. Empty when the
    /// preferred provider worked on the first try.
    pub failures: Vec<(SearchProvider, String)>,
}

/// Search with engine fallback (core's policy): a provider that errors or
/// returns zero results is retried on the next engine, so an empty list
/// means every engine agreed there was nothing.
pub async fn search_with_fallback(
    preferred: SearchProvider,
    query: &str,
    max_results: usize,
) -> Result<SearchWithFallback> {
    let tiers = browser::page_tiers();
    let loaders: Vec<&dyn ResultsPageLoader> = tiers.iter().map(|t| t.as_ref()).collect();
    let preferred: SearchEngine = preferred.into();
    let outcome = chain::search_with_tiers(query, preferred, &options(max_results), &loaders)
        .await
        .map_err(|error| match error {
            SearchError::InvalidQuery => anyhow::anyhow!("The search query is empty"),
            SearchError::AllEnginesFailed(failures) => anyhow::anyhow!(
                "All search providers failed: {}",
                failures
                    .iter()
                    .map(|f| f.reason.clone())
                    .collect::<Vec<_>>()
                    .join("; ")
            ),
        })?;
    Ok(SearchWithFallback {
        response: response(query, outcome.engine.into(), outcome.results),
        failures: outcome
            .failures
            .into_iter()
            .map(|f| (f.engine.into(), f.reason))
            .collect(),
    })
}
