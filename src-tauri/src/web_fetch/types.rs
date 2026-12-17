use lazy_static::lazy_static;
use reqwest::Client;
use std::time::Duration;

pub use chatshell_agent_core::web_fetch::{FetchedWebResource, WebFetchMetadata};

lazy_static! {
    /// Shared HTTP client with connection pooling
    pub static ref HTTP_CLIENT: Client = Client::builder()
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(10))
        .user_agent("Mozilla/5.0 (compatible; ChatShell/1.0)")
        .build()
        .expect("Failed to create HTTP client");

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
