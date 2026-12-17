//! Desktop's page tiers for results pages, after core's plain-HTTP tier:
//! Obscura (when installed), the system WebView, then headless Chrome.

use std::sync::Arc;
use std::time::Duration;

use anyhow::Result;
use futures::future::BoxFuture;

use chatshell_agent_core::web_search_chain::{ResultsPageLoader, SERP_USER_AGENT};

use crate::web_fetch::{
    STEALTH_JS, create_new_browser, obscura_fetch_html, obscura_is_configured, webview_fetch_html,
    webview_is_available,
};

struct Obscura;

impl ResultsPageLoader for Obscura {
    fn load(&self, url: String, _timeout_secs: u64) -> BoxFuture<'static, Result<String, String>> {
        Box::pin(async move { obscura_fetch_html(&url).await.map_err(|e| e.to_string()) })
    }
}

struct WebView;

impl ResultsPageLoader for WebView {
    fn load(&self, url: String, _timeout_secs: u64) -> BoxFuture<'static, Result<String, String>> {
        Box::pin(async move { webview_fetch_html(&url).await.map_err(|e| e.to_string()) })
    }
}

struct Chrome;

impl ResultsPageLoader for Chrome {
    fn load(&self, url: String, _timeout_secs: u64) -> BoxFuture<'static, Result<String, String>> {
        Box::pin(async move {
            // headless_chrome is synchronous.
            match tokio::task::spawn_blocking(move || load_with_chrome(&url)).await {
                Ok(result) => result.map_err(|e| e.to_string()),
                Err(e) => Err(format!("Headless browser task failed: {e}")),
            }
        })
    }
}

/// The tiers available on this machine, in order.
pub(super) fn page_tiers() -> Vec<Arc<dyn ResultsPageLoader>> {
    let mut tiers: Vec<Arc<dyn ResultsPageLoader>> = Vec::new();
    if obscura_is_configured() {
        tiers.push(Arc::new(Obscura));
    }
    if webview_is_available() {
        tiers.push(Arc::new(WebView));
    }
    tiers.push(Arc::new(Chrome));
    tiers
}

/// How long a results page gets to render after navigation: Bing builds
/// its list later than the others.
fn settle_time(url: &str) -> Duration {
    if url.contains("bing.com") {
        Duration::from_secs(4)
    } else {
        Duration::from_secs(3)
    }
}

/// Load a results page in headless Chrome with stealth mode.
fn load_with_chrome(url: &str) -> Result<String> {
    tracing::info!("🔍 [web_search] Loading in headless Chrome: {}", url);
    let browser = create_new_browser()?;
    let tab = browser
        .new_tab()
        .map_err(|e| anyhow::anyhow!("Failed to create tab: {}", e))?;
    tab.set_user_agent(SERP_USER_AGENT, Some("en-US,en;q=0.9"), Some("macOS"))
        .map_err(|e| anyhow::anyhow!("Failed to set user agent: {}", e))?;
    // A blank page first, to inject the stealth script before the engine
    // loads.
    tab.navigate_to("about:blank")
        .map_err(|e| anyhow::anyhow!("Failed to navigate to blank: {}", e))?;
    tab.wait_until_navigated()
        .map_err(|e| anyhow::anyhow!("Blank navigation timeout: {}", e))?;
    tab.evaluate(&STEALTH_JS, false)
        .map_err(|e| anyhow::anyhow!("Failed to inject stealth JS: {}", e))?;
    tab.navigate_to(url)
        .map_err(|e| anyhow::anyhow!("Failed to navigate: {}", e))?;
    tab.wait_until_navigated()
        .map_err(|e| anyhow::anyhow!("Navigation timeout: {}", e))?;
    std::thread::sleep(settle_time(url));
    let html = tab
        .get_content()
        .map_err(|e| anyhow::anyhow!("Failed to get page content: {}", e))?;
    tracing::info!("📄 [web_search] Got {} bytes of HTML", html.len());
    Ok(html)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chrome_is_always_the_last_tier() {
        // No WebView in the test binary; obscura depends on the machine.
        let tiers = page_tiers();
        let expected = if obscura_is_configured() { 2 } else { 1 };
        assert_eq!(tiers.len(), expected);
    }

    #[test]
    fn bing_gets_longer_to_settle() {
        assert_eq!(
            settle_time("https://www.bing.com/search?q=x"),
            Duration::from_secs(4)
        );
        assert_eq!(
            settle_time("https://html.duckduckgo.com/html/?q=x"),
            Duration::from_secs(3)
        );
    }
}
