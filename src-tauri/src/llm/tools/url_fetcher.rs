//! The `read` tool's remote-URL fetcher on desktop. Direct image URLs
//! reach `read` this way: `web_fetch` (core's tool) steers them here
//! instead of downloading bytes to disk.

use chatshell_agent_core::tools::{UrlByteFetcher, UrlBytes};
use futures::StreamExt;
use futures::future::BoxFuture;

use crate::web_fetch::{HTTP_CLIENT, MAX_REMOTE_SOURCE_BYTES};

/// Desktop HTTP adapter for the core read tool's remote-URL seam.
///
/// The response stays in memory and is bounded before it reaches `ReadTool`;
/// redirects are handled by the shared application client.
#[derive(Debug, Clone, Default)]
pub struct HttpUrlByteFetcher;

impl UrlByteFetcher for HttpUrlByteFetcher {
    fn fetch(&self, url: &str) -> BoxFuture<'static, Result<UrlBytes, String>> {
        let url = url.to_string();
        Box::pin(async move {
            let parsed =
                reqwest::Url::parse(&url).map_err(|error| format!("Invalid URL: {error}"))?;
            if !matches!(parsed.scheme(), "http" | "https") {
                return Err(format!("Unsupported URL scheme: {}", parsed.scheme()));
            }

            let response = HTTP_CLIENT
                .get(parsed)
                .header(
                    "Accept",
                    "image/*, text/*, application/json, application/xml, */*",
                )
                .send()
                .await
                .map_err(|error| format!("HTTP request failed: {error}"))?;
            if !response.status().is_success() {
                return Err(format!("HTTP error: {}", response.status()));
            }

            if let Some(content_length) = response.content_length()
                && content_length > MAX_REMOTE_SOURCE_BYTES as u64
            {
                return Err(format!(
                    "Response exceeds the {} byte source limit (declared {} bytes)",
                    MAX_REMOTE_SOURCE_BYTES, content_length
                ));
            }

            let final_url = response.url().to_string();
            let mime_type = response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok())
                .unwrap_or("")
                .to_string();
            let initial_capacity = response
                .content_length()
                .and_then(|length| usize::try_from(length).ok())
                .unwrap_or(0)
                .min(MAX_REMOTE_SOURCE_BYTES);
            let mut bytes = Vec::with_capacity(initial_capacity);
            let mut stream = response.bytes_stream();
            while let Some(chunk) = stream.next().await {
                let chunk =
                    chunk.map_err(|error| format!("Failed to read response body: {error}"))?;
                let next_len = bytes
                    .len()
                    .checked_add(chunk.len())
                    .ok_or_else(|| "Response size overflow".to_string())?;
                if next_len > MAX_REMOTE_SOURCE_BYTES {
                    return Err(format!(
                        "Response exceeds the {} byte source limit",
                        MAX_REMOTE_SOURCE_BYTES
                    ));
                }
                bytes.extend_from_slice(&chunk);
            }

            Ok(UrlBytes {
                bytes,
                mime_type,
                final_url,
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rig::tool::{Tool, ToolContext};
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    async fn serve_one_response(content_type: &str, body: Vec<u8>, declared_len: u64) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let content_type = content_type.to_string();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0u8; 2048];
            let _ = socket.read(&mut request).await;
            let headers = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                content_type, declared_len
            );
            socket.write_all(headers.as_bytes()).await.unwrap();
            socket.write_all(&body).await.unwrap();
        });
        format!("http://{}/image", address)
    }

    #[tokio::test]
    async fn read_url_fetcher_returns_raw_response() {
        let body = b"remote image bytes".to_vec();
        let url = serve_one_response("image/jpeg", body.clone(), body.len() as u64).await;

        let fetched = HttpUrlByteFetcher.fetch(&url).await.unwrap();

        assert_eq!(fetched.bytes, body);
        assert_eq!(fetched.mime_type, "image/jpeg");
        assert_eq!(fetched.final_url, url);
    }

    #[tokio::test]
    async fn read_tool_consumes_remote_image_in_memory() {
        use chatshell_agent_core::tools::{ReadArgs, ReadTool};

        let png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0DIHDR\x00\x00\x00\x64\x00\x00\x00\x64".to_vec();
        let url = serve_one_response("image/png", png.clone(), png.len() as u64).await;
        let tool = ReadTool::new()
            .with_main_model_vision(false)
            .with_url_fetcher(Arc::new(HttpUrlByteFetcher));
        let mut context = ToolContext::new();

        let output = tool
            .call(
                &mut context,
                ReadArgs {
                    path: url,
                    offset: None,
                    limit: None,
                    pages: None,
                    question: None,
                    sheet: None,
                    range: None,
                    formulas: false,
                    time: None,
                },
            )
            .await
            .unwrap();

        assert!(output.contains("[Image: PNG, 100x100"), "output: {output}");
        assert!(
            output.contains("does not accept image input"),
            "output: {output}"
        );
    }

    #[tokio::test]
    async fn read_url_fetcher_rejects_declared_oversize() {
        let url = serve_one_response(
            "image/png",
            Vec::new(),
            (MAX_REMOTE_SOURCE_BYTES + 1) as u64,
        )
        .await;

        let error = HttpUrlByteFetcher.fetch(&url).await.unwrap_err();

        assert!(error.contains("source limit"), "error: {error}");
    }

    #[tokio::test]
    async fn read_url_fetcher_rejects_non_http_scheme() {
        let error = HttpUrlByteFetcher
            .fetch("file:///tmp/image.png")
            .await
            .unwrap_err();

        assert!(error.contains("Unsupported URL scheme"), "error: {error}");
    }
}
