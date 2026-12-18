//! Desktop's web fetch: the user's fetch settings and the browser tiers
//! this app owns (the system WebView and headless Chrome). Which tier
//! runs, escalation of JavaScript shells and partial results are decided
//! by core's `web_fetch_chain`, the same chain the mobile apps run.

use std::sync::Arc;

use futures::future::BoxFuture;

use chatshell_agent_core::web_fetch_chain::{
    FetchMode as CoreMode, FetchOptions, HtmlRenderer, PageRenderer, obscura_renderer,
};

use super::headless::fetch_with_headless_browser;
#[cfg(test)]
use super::types::FetchedWebResource;
use super::webview_fetch;

/// Fetch mode from settings
#[derive(Debug, Clone, PartialEq, Default)]
pub enum FetchMode {
    #[default]
    Local,
    Api,
}

/// Local fetch method
#[derive(Debug, Clone, PartialEq, Default)]
pub enum LocalMethod {
    /// HTTP first, then the full browser chain.
    #[default]
    Auto,
    /// Plain HTTP only, no browser fallback.
    FetchOnly,
    /// Skip plain HTTP; Obscura first (offered in settings only when the
    /// binary is installed), degrading through WebView to Chrome.
    ObscuraOnly,
    /// Skip plain HTTP and Obscura; system WebView first, degrading to
    /// headless Chrome.
    WebViewOnly,
    /// Headless Chrome directly (the classic heavy-weight path).
    ChromeOnly,
}

/// Configuration for web fetching
#[derive(Debug, Clone, Default)]
pub struct FetchConfig {
    pub mode: FetchMode,
    pub local_method: LocalMethod,
    pub jina_api_key: Option<String>,
}

/// Hard cap for a single remote source handed to an agent tool. Bounded by
/// the read tool's URL fetcher; web_fetch itself no longer downloads image
/// bodies.
pub(crate) const MAX_REMOTE_SOURCE_BYTES: usize = 20 * 1024 * 1024;

type Tier = (&'static str, Arc<dyn PageRenderer>);

/// The system WebView, when the app has registered its handle.
fn webview_tier() -> Option<Tier> {
    webview_fetch::is_available().then(|| {
        let renderer = HtmlRenderer::new("webview", |url: String| {
            Box::pin(async move {
                webview_fetch::fetch_html(&url)
                    .await
                    .map_err(|e| format!("System webview fetch failed: {e}"))
            }) as BoxFuture<'static, Result<String, String>>
        });
        ("webview", Arc::new(renderer) as Arc<dyn PageRenderer>)
    })
}

/// Headless Chrome, the last browser tier; it runs on a blocking thread.
fn chrome_tier() -> Tier {
    let renderer = HtmlRenderer::new("chrome", |url: String| {
        Box::pin(async move {
            match tokio::task::spawn_blocking(move || fetch_with_headless_browser(&url)).await {
                Ok(Ok(html)) => Ok(html),
                Ok(Err(e)) => Err(format!("Headless browser fetch failed: {e}")),
                Err(e) => Err(format!("Headless browser task failed: {e}")),
            }
        }) as BoxFuture<'static, Result<String, String>>
    });
    ("chrome", Arc::new(renderer))
}

fn obscura_tier() -> Option<Tier> {
    obscura_renderer().map(|renderer| ("obscura", renderer))
}

/// The core chain options and browser tiers for the user's settings.
/// Jina is used only when the user picked the API mode.
fn chain_for(config: &FetchConfig, max_chars: Option<usize>) -> (FetchOptions, Vec<Tier>) {
    let options = |mode, jina_api_key| FetchOptions {
        mode,
        max_chars,
        jina_api_key,
    };
    let from_webview = || webview_tier().into_iter().chain([chrome_tier()]);
    let from_obscura = || obscura_tier().into_iter().chain(from_webview()).collect();
    match (&config.mode, &config.local_method) {
        (FetchMode::Api, _) => (
            options(CoreMode::JinaOnly, config.jina_api_key.clone()),
            vec![],
        ),
        (FetchMode::Local, LocalMethod::Auto) => (options(CoreMode::Auto, None), from_obscura()),
        (FetchMode::Local, LocalMethod::FetchOnly) => (options(CoreMode::HttpOnly, None), vec![]),
        (FetchMode::Local, LocalMethod::ObscuraOnly) => {
            (options(CoreMode::RendererOnly, None), from_obscura())
        }
        (FetchMode::Local, LocalMethod::WebViewOnly) => (
            options(CoreMode::RendererOnly, None),
            from_webview().collect(),
        ),
        (FetchMode::Local, LocalMethod::ChromeOnly) => {
            (options(CoreMode::RendererOnly, None), vec![chrome_tier()])
        }
    }
}

/// The `web_fetch` tool for an agent turn: core's tool over the chain the
/// user's settings select.
pub fn agent_tool(config: &FetchConfig) -> chatshell_agent_core::tools::web::WebFetchTool {
    let (options, tiers) = chain_for(config, None);
    chatshell_agent_core::tools::web::WebFetchTool::with_renderers(
        options,
        tiers.into_iter().map(|(_, renderer)| renderer).collect(),
    )
}

/// Fetch one page with the user's settings.
#[cfg(test)]
async fn fetch_web_resource_with_config(
    url: &str,
    max_chars: Option<usize>,
    config: &FetchConfig,
) -> FetchedWebResource {
    let (options, tiers) = chain_for(config, max_chars);
    let renderers: Vec<&dyn PageRenderer> = tiers.iter().map(|(_, r)| r.as_ref()).collect();
    chatshell_agent_core::web_fetch_chain::fetch_resource(url, &options, &renderers).await
}

/// The chain the user's settings select, for attaching web pages to a
/// message (core `link_attachments`).
pub fn link_chain(config: &FetchConfig) -> (FetchOptions, Vec<Arc<dyn PageRenderer>>) {
    let (options, tiers) = chain_for(config, None);
    (options, tiers.into_iter().map(|(_, r)| r).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    // ---- one-shot loopback HTTP helpers ----
    //
    // Same convention as the `web_fetch` tool tests: bind an ephemeral
    // 127.0.0.1 port, accept exactly one request, answer with a raw
    // HTTP/1.1 response, close.

    async fn serve_raw_response(
        status_line: &str,
        content_type: Option<&str>,
        body: Vec<u8>,
        declared_len: u64,
    ) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let status_line = status_line.to_string();
        let content_type = content_type.map(str::to_string);
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0u8; 2048];
            let _ = socket.read(&mut request).await;
            let mut headers = format!(
                "HTTP/1.1 {}\r\nContent-Length: {}\r\nConnection: close\r\n",
                status_line, declared_len
            );
            if let Some(content_type) = content_type {
                headers.push_str(&format!("Content-Type: {}\r\n", content_type));
            }
            headers.push_str("\r\n");
            socket.write_all(headers.as_bytes()).await.unwrap();
            socket.write_all(&body).await.unwrap();
        });
        format!("http://{}/resource", address)
    }

    async fn serve_one_response(content_type: &str, body: Vec<u8>, declared_len: u64) -> String {
        serve_raw_response("200 OK", Some(content_type), body, declared_len).await
    }

    fn fetch_only_config() -> FetchConfig {
        FetchConfig {
            mode: FetchMode::Local,
            local_method: LocalMethod::FetchOnly,
            jina_api_key: None,
        }
    }

    // ---- desktop tiers ----
    //
    // The chain itself (escalation, partial results, tier order) is tested
    // in core's `web_fetch_chain`. Whether obscura or Chrome is installed
    // depends on the developer machine, so only the offline-deterministic
    // desktop wiring is pinned here.

    #[test]
    fn tier_lists_follow_the_local_method() {
        let tiers = |local_method| {
            let config = FetchConfig {
                local_method,
                ..fetch_only_config()
            };
            chain_for(&config, None)
                .1
                .iter()
                .map(|(tier, _)| *tier)
                .collect::<Vec<_>>()
        };
        // No WebView in the test binary; obscura depends on the machine.
        let obscura = chatshell_agent_core::web_fetch::obscura::is_configured();
        let with_obscura = |rest: &[&'static str]| {
            let mut list = if obscura { vec!["obscura"] } else { vec![] };
            list.extend_from_slice(rest);
            list
        };
        assert_eq!(tiers(LocalMethod::Auto), with_obscura(&["chrome"]));
        assert_eq!(tiers(LocalMethod::ObscuraOnly), with_obscura(&["chrome"]));
        assert_eq!(tiers(LocalMethod::WebViewOnly), vec!["chrome"]);
        assert_eq!(tiers(LocalMethod::ChromeOnly), vec!["chrome"]);
        assert!(tiers(LocalMethod::FetchOnly).is_empty());

        let api = FetchConfig {
            mode: FetchMode::Api,
            local_method: LocalMethod::Auto,
            jina_api_key: Some("key".into()),
        };
        let (options, renderers) = chain_for(&api, Some(10));
        assert_eq!(options.mode, CoreMode::JinaOnly);
        assert_eq!(options.jina_api_key.as_deref(), Some("key"));
        assert!(renderers.is_empty());
    }

    #[test]
    fn webview_tier_cannot_engage_in_the_test_binary() {
        // set_app_handle runs only from the Tauri app setup in lib.rs.
        assert!(!webview_fetch::is_available());
    }

    // ---- config dispatch ----

    #[tokio::test]
    async fn local_dispatch_auto_and_fetch_only_share_the_http_path() {
        let body = b"dispatch probe body".to_vec();
        let auto_url = serve_one_response("text/plain", body.clone(), body.len() as u64).await;
        let only_url = serve_one_response("text/plain", body.clone(), body.len() as u64).await;
        let auto_config = FetchConfig {
            mode: FetchMode::Local,
            local_method: LocalMethod::Auto,
            jina_api_key: None,
        };

        let auto = fetch_web_resource_with_config(&auto_url, None, &auto_config).await;
        let only = fetch_web_resource_with_config(&only_url, None, &fetch_only_config()).await;

        for result in [&auto, &only] {
            assert_eq!(result.extraction_error, None);
            assert_eq!(result.content, "dispatch probe body");
            assert_eq!(result.mime_type, "text/plain");
            assert_eq!(result.metadata.tier.as_deref(), Some("http"));
        }

        // ObscuraOnly / WebViewOnly / ChromeOnly and the Auto fallback
        // branch are intentionally not pinned: each resolves to spawning
        // an external browser (obscura binary, headless Chrome) whose
        // availability and output depend on the developer machine, so no
        // offline-deterministic assertion exists for them. FetchMode::Api
        // likewise requires the real r.jina.ai endpoint.
    }
}
