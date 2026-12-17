use lazy_static::lazy_static;
use std::sync::LazyLock;

pub use chatshell_agent_core::web_fetch::{FetchedWebResource, WebFetchMetadata};

/// Core's pooled fetch client (a clone shares its connection pool).
pub static HTTP_CLIENT: LazyLock<reqwest::Client> =
    LazyLock::new(|| chatshell_agent_core::web_fetch::http_client().clone());

lazy_static! {
    /// Stealth JavaScript to hide headless browser detection
    pub static ref STEALTH_JS: String = r#"
        // Override webdriver property
        Object.defineProperty(navigator, 'webdriver', {
            get: () => undefined,
        });
        
        // Override plugins to look like a real browser
        Object.defineProperty(navigator, 'plugins', {
            get: () => [1, 2, 3, 4, 5],
        });
        
        // Override languages
        Object.defineProperty(navigator, 'languages', {
            get: () => ['en-US', 'en'],
        });
        
        // Add chrome runtime (missing in headless)
        window.chrome = {
            runtime: {},
        };
        
        // Override permissions query
        if (window.navigator.permissions) {
            const originalQuery = window.navigator.permissions.query;
            window.navigator.permissions.query = (parameters) => (
                parameters.name === 'notifications' ?
                    Promise.resolve({ state: Notification.permission }) :
                    originalQuery(parameters)
            );
        }
    "#.to_string();
}
