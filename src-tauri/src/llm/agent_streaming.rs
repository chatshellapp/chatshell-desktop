//! Agent streaming: desktop's adapter over the shared turn loop.
//!
//! The loop itself (cancellation, reasoning correlation, error recovery,
//! thinking extraction) lives in `chatshell_agent_core::conversation`; this
//! module maps its events onto desktop's `StreamChunkType` callback and its
//! result onto [`ChatResponse`].

use anyhow::Result;
use chatshell_agent_core::conversation::{self, TurnEvent, TurnOptions};
use rig::agent::Agent;
use rig::completion::Message;
use tokio_util::sync::CancellationToken;

use crate::llm::ChatResponse;
use crate::llm::common::{StreamChunkType, ToolCallInfo, ToolResultInfo};

pub use chatshell_agent_core::conversation::StreamErrors;
#[cfg(test)]
use chatshell_agent_core::conversation::{image_data_urls, strip_internal_prefixes};

/// Reported as the turn's interruption when the model stopped because it
/// reached `max_tokens`: the saved reply is partial, and without this it
/// looks like a complete answer that simply ends mid-sentence.
pub const OUTPUT_LIMIT_REACHED: &str = "The response was cut off because it reached the output \
     token limit (max_tokens). Raise Max Tokens in the model parameters to allow longer replies.";

/// Implementation for streaming with any agent type
pub async fn stream_agent(
    agent: Agent,
    prompt: Message,
    chat_history: Vec<Message>,
    cancel_token: CancellationToken,
    callback: impl FnMut(String, StreamChunkType) -> bool + Send,
    log_prefix: &str,
) -> Result<ChatResponse> {
    stream_agent_with(
        agent,
        prompt,
        chat_history,
        cancel_token,
        callback,
        log_prefix,
        StreamErrors::Log,
    )
    .await
}

/// Map one shared-loop event onto desktop's callback shape.
fn to_chunk(event: TurnEvent) -> (String, StreamChunkType) {
    match event {
        TurnEvent::TextDelta { text } => (text, StreamChunkType::Text),
        TurnEvent::ReasoningDelta { text } => (text, StreamChunkType::Reasoning),
        TurnEvent::ToolCallQueued {
            id,
            call_id,
            name,
            arguments_json,
        } => (
            String::new(),
            StreamChunkType::ToolCall(ToolCallInfo {
                id,
                call_id,
                tool_name: name,
                tool_input: arguments_json,
            }),
        ),
        TurnEvent::ToolCallCompleted { id, output } => (
            String::new(),
            StreamChunkType::ToolResult(ToolResultInfo {
                id,
                tool_output: output,
            }),
        ),
        TurnEvent::Image { data_url } => (data_url.clone(), StreamChunkType::Image(data_url)),
    }
}

/// [`stream_agent`] with the error reporting chosen by the caller.
pub async fn stream_agent_with(
    agent: Agent,
    prompt: Message,
    chat_history: Vec<Message>,
    cancel_token: CancellationToken,
    mut callback: impl FnMut(String, StreamChunkType) -> bool + Send,
    log_prefix: &str,
    errors: StreamErrors,
) -> Result<ChatResponse> {
    let options = TurnOptions::new(conversation::DESKTOP_MAX_TURNS, log_prefix).with_errors(errors);
    let mut sink = |event: TurnEvent| {
        let (payload, kind) = to_chunk(event);
        callback(payload, kind)
    };
    let result = conversation::run_turn(
        agent,
        prompt,
        chat_history,
        &cancel_token,
        &options,
        &mut sink,
    )
    .await
    .map_err(|error| match error {
        chatshell_agent_core::types::AgentError::Provider(message) => anyhow::anyhow!(message),
        other => anyhow::anyhow!(other.to_string()),
    })?;

    let interrupted = if result.cancelled {
        None
    } else {
        result.interrupted.or_else(|| {
            result
                .output_limited
                .then(|| OUTPUT_LIMIT_REACHED.to_string())
        })
    };
    Ok(ChatResponse {
        content: result.content,
        thinking_content: result.reasoning,
        tokens: None,
        interrupted,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rig::completion::FinishReason;
    use rig::message::{AssistantContent, DocumentSourceKind, Image, Reasoning};
    use std::collections::VecDeque;
    use std::convert::Infallible;
    use std::sync::{Arc, Mutex};

    use crate::llm::permission::{
        ApprovalDecision, ApprovalRegistry, GrantStore, PermissionEmitter, PermissionGate,
        PermissionHook,
    };
    use chatshell_agent_core::permission::PermissionMode;
    use rig::agent::AgentBuilder;
    use rig::completion::{
        CompletionError, CompletionModel, CompletionRequest, CompletionResponse, Usage,
    };
    use rig::message::{ImageMediaType, ReasoningContent};
    use rig::streaming::{
        RawStreamingChoice, RawStreamingToolCall, StreamFinal, StreamPartId,
        StreamingCompletionResponse, WireId,
    };
    use rig::tool::{Tool, ToolContext};
    use serde::Deserialize;
    use serde_json::json;
    use std::collections::HashMap;
    /// One raw provider event, yielded by the scripted model in order.
    type MockEvent = Result<RawStreamingChoice, CompletionError>;

    fn text_event(text: &str) -> MockEvent {
        Ok(RawStreamingChoice::Message(text.to_string()))
    }

    fn reasoning_delta_event(id: &str, text: &str) -> MockEvent {
        Ok(RawStreamingChoice::ReasoningDelta {
            id: StreamPartId::wire(id),
            provider_id: None,
            reasoning: text.to_string(),
        })
    }

    /// A wire-sent reasoning block end restating the whole block text — the
    /// shape Anthropic emits at `content_block_stop` after thinking deltas.
    fn reasoning_restatement_event(id: &str, text: &str) -> MockEvent {
        Ok(RawStreamingChoice::ReasoningEnd {
            id: StreamPartId::wire(id),
            reasoning: Some(Reasoning {
                id: None,
                content: vec![ReasoningContent::Text {
                    text: text.to_string(),
                    signature: None,
                }],
            }),
            signature: None,
            wire_sent: true,
        })
    }

    fn reasoning_block_event(id: &str, content: ReasoningContent) -> MockEvent {
        Ok(RawStreamingChoice::Reasoning {
            id: StreamPartId::wire(id),
            provider_id: None,
            content,
        })
    }

    fn tool_call_event(call_id: &str, name: &str, arguments: serde_json::Value) -> MockEvent {
        Ok(RawStreamingChoice::ToolCall(RawStreamingToolCall {
            id: StreamPartId::wire(call_id),
            tool_id: WireId::new(call_id),
            internal_call_id: format!("internal-{call_id}"),
            call_id: Some(call_id.to_string()),
            name: name.to_string(),
            arguments,
            signature: None,
            additional_params: None,
        }))
    }

    fn final_event() -> MockEvent {
        Ok(RawStreamingChoice::FinalResponse(StreamFinal::new(
            "mock",
            Usage::new(),
        )))
    }

    fn length_final_event() -> MockEvent {
        Ok(RawStreamingChoice::FinalResponse(
            StreamFinal::new("mock", Usage::new()).with_finish_reason(FinishReason::Length),
        ))
    }

    fn error_event(message: &str) -> MockEvent {
        Err(CompletionError::ProviderError(message.to_string()))
    }

    /// Deterministic offline completion model: each model call pops the next
    /// scripted turn of raw provider events. Being called more times than
    /// scripted fails the test.
    struct ScriptedModel {
        turns: Arc<Mutex<VecDeque<Vec<MockEvent>>>>,
    }

    impl CompletionModel for ScriptedModel {
        async fn completion(
            &self,
            _request: CompletionRequest,
        ) -> Result<CompletionResponse, CompletionError> {
            Err(CompletionError::ResponseError(
                "non-streaming completion is not scripted".to_string(),
            ))
        }

        async fn stream(
            &self,
            _request: CompletionRequest,
        ) -> Result<StreamingCompletionResponse, CompletionError> {
            let events = self
                .turns
                .lock()
                .unwrap()
                .pop_front()
                .expect("scripted model was called more times than scripted");
            Ok(StreamingCompletionResponse::stream(
                "mock",
                Box::pin(futures::stream::iter(events)),
            ))
        }
    }

    #[derive(Deserialize)]
    struct EchoArgs {
        text: String,
    }

    /// Minimal registered tool whose result ("echo: <text>") is recognizable
    /// in the tool-result chunks observed through the callback.
    struct EchoTool;

    impl Tool for EchoTool {
        const NAME: &'static str = "echo";
        type Args = EchoArgs;
        type Output = String;
        type Error = Infallible;

        fn description(&self) -> String {
            "Echo the text argument back".to_string()
        }

        fn parameters(&self) -> serde_json::Value {
            json!({
                "type": "object",
                "properties": { "text": { "type": "string" } },
                "required": ["text"]
            })
        }

        async fn call(
            &self,
            _context: &mut ToolContext,
            args: EchoArgs,
        ) -> Result<String, Infallible> {
            Ok(format!("echo: {}", args.text))
        }
    }

    fn build_agent(turns: Vec<Vec<MockEvent>>, with_echo_tool: bool) -> Agent {
        let model = ScriptedModel {
            turns: Arc::new(Mutex::new(turns.into())),
        };
        if with_echo_tool {
            AgentBuilder::new(model).tool(EchoTool).build()
        } else {
            AgentBuilder::new(model).build()
        }
    }

    /// Comparable snapshot of one callback chunk (payload plus type).
    #[derive(Debug, PartialEq)]
    enum Chunk {
        Text(String),
        Reasoning(String),
        ToolCall {
            id: String,
            call_id: Option<String>,
            name: String,
            input: String,
        },
        ToolResult {
            id: String,
            output: String,
        },
        Image(String),
    }

    fn normalize(payload: &str, kind: &StreamChunkType) -> Chunk {
        match kind {
            StreamChunkType::Text => Chunk::Text(payload.to_string()),
            StreamChunkType::Reasoning => Chunk::Reasoning(payload.to_string()),
            StreamChunkType::ToolCall(info) => Chunk::ToolCall {
                id: info.id.clone(),
                call_id: info.call_id.clone(),
                name: info.tool_name.clone(),
                input: info.tool_input.clone(),
            },
            StreamChunkType::ToolResult(info) => Chunk::ToolResult {
                id: info.id.clone(),
                output: info.tool_output.clone(),
            },
            StreamChunkType::Image(url) => Chunk::Image(url.clone()),
        }
    }

    /// Run `stream_agent` over the scripted turns, recording every callback
    /// chunk in order.
    async fn record(
        turns: Vec<Vec<MockEvent>>,
        with_echo_tool: bool,
    ) -> (anyhow::Result<ChatResponse>, Vec<Chunk>) {
        let mut chunks: Vec<Chunk> = Vec::new();
        let result = stream_agent(
            build_agent(turns, with_echo_tool),
            Message::user("test prompt"),
            Vec::new(),
            CancellationToken::new(),
            |payload, kind| {
                chunks.push(normalize(&payload, &kind));
                true
            },
            "test",
        )
        .await;
        (result, chunks)
    }

    /// Build an agent whose tool calls pass through the permission gate.
    /// `auto_answer` resolves every emitted request immediately (None:
    /// nothing answers — yolo mode needs no answer).
    fn build_gated_agent(
        turns: Vec<Vec<MockEvent>>,
        mode: PermissionMode,
        auto_answer: Option<ApprovalDecision>,
    ) -> Agent {
        let model = ScriptedModel {
            turns: Arc::new(Mutex::new(turns.into())),
        };
        let registry = ApprovalRegistry::new();
        let grants: GrantStore = Arc::new(std::sync::Mutex::new(HashMap::new()));
        let emitter: PermissionEmitter = {
            let registry = registry.clone();
            Arc::new(move |event, payload| {
                if let (Some(decision), Some(id)) = (auto_answer, payload["request_id"].as_str())
                    && event == crate::llm::permission::PERMISSION_REQUESTED_EVENT
                {
                    let _ = registry.resolve(id, decision);
                }
            })
        };
        let gate = PermissionGate::new("test-conv".to_string(), mode, grants, registry, emitter);
        AgentBuilder::new(model)
            .add_hook(PermissionHook::new(gate))
            .tool(EchoTool)
            .build()
    }

    /// `record`, but over a caller-built agent (gated variants).
    async fn record_agent(agent: Agent) -> (anyhow::Result<ChatResponse>, Vec<Chunk>) {
        let mut chunks: Vec<Chunk> = Vec::new();
        let result = stream_agent(
            agent,
            Message::user("test prompt"),
            Vec::new(),
            CancellationToken::new(),
            |payload, kind| {
                chunks.push(normalize(&payload, &kind));
                true
            },
            "test",
        )
        .await;
        (result, chunks)
    }

    fn gated_turns() -> Vec<Vec<MockEvent>> {
        vec![
            vec![
                text_event("Checking."),
                tool_call_event("call-1", "echo", json!({"text": "hi"})),
                final_event(),
            ],
            vec![text_event("done after tool"), final_event()],
        ]
    }

    /// rig releases a turn's tool results only after the whole batch ran;
    /// the progress hook must report each call as it starts and finishes,
    /// before that release, in execution order.
    #[tokio::test]
    async fn tool_progress_hook_reports_each_call_before_the_batch_results() {
        use crate::llm::tool_progress::{ToolProgressEvent, ToolProgressHook};

        let timeline: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let hook_timeline = timeline.clone();
        let hook = ToolProgressHook::new(Arc::new(move |event| {
            hook_timeline.lock().unwrap().push(match event {
                ToolProgressEvent::Running { tool_call_id } => format!("running {tool_call_id}"),
                ToolProgressEvent::Finished {
                    tool_call_id,
                    duration_ms,
                } => format!("finished {tool_call_id} {}", duration_ms.is_some()),
            });
        }));
        let model = ScriptedModel {
            turns: Arc::new(Mutex::new(
                vec![
                    vec![
                        tool_call_event("call-1", "echo", json!({"text": "one"})),
                        tool_call_event("call-2", "echo", json!({"text": "two"})),
                        final_event(),
                    ],
                    vec![text_event("done"), final_event()],
                ]
                .into(),
            )),
        };
        let agent = AgentBuilder::new(model)
            .add_hook(hook)
            .tool(EchoTool)
            .build();

        let stream_timeline = timeline.clone();
        let result = stream_agent(
            agent,
            Message::user("test prompt"),
            Vec::new(),
            CancellationToken::new(),
            |payload, kind| {
                let entry = match normalize(&payload, &kind) {
                    Chunk::ToolCall { id, .. } => format!("call {id}"),
                    Chunk::ToolResult { id, .. } => format!("result {id}"),
                    _ => return true,
                };
                stream_timeline.lock().unwrap().push(entry);
                true
            },
            "test",
        )
        .await;
        result.expect("stream completes");

        assert_eq!(
            *timeline.lock().unwrap(),
            vec![
                "call call-1",
                "call call-2",
                "running call-1",
                "finished call-1 true",
                "running call-2",
                "finished call-2 true",
                "result call-1",
                "result call-2",
            ]
        );
    }

    #[tokio::test]
    async fn error_after_output_returns_partial_content_marked_interrupted() {
        let (result, _chunks) = record_agent(build_agent(
            vec![vec![text_event("partial"), error_event("connection reset")]],
            false,
        ))
        .await;
        let response = result.expect("partial output is returned, not an error");
        assert_eq!(response.content, "partial");
        assert!(
            response
                .interrupted
                .as_deref()
                .is_some_and(|e| e.contains("connection reset"))
        );
    }

    #[tokio::test]
    async fn permission_hook_ask_mode_allow_runs_the_tool() {
        let (result, chunks) = record_agent(build_gated_agent(
            gated_turns(),
            PermissionMode::Ask,
            Some(ApprovalDecision::AllowOnce),
        ))
        .await;
        let response = result.expect("stream should succeed");
        assert!(response.content.contains("done after tool"));
        assert!(chunks.iter().any(|c| matches!(
            c,
            Chunk::ToolResult { output, .. } if output.contains("echo: hi")
        )));
    }

    #[tokio::test]
    async fn permission_hook_ask_mode_denial_skips_the_tool() {
        let (result, chunks) = record_agent(build_gated_agent(
            gated_turns(),
            PermissionMode::Ask,
            Some(ApprovalDecision::Deny),
        ))
        .await;
        let response = result.expect("stream should succeed");
        // The loop continues: the model sees the denial and finishes.
        assert!(response.content.contains("done after tool"));
        assert!(chunks.iter().any(|c| matches!(
            c,
            Chunk::ToolResult { output, .. } if output.contains("Permission denied")
                && output.contains("User denied")
        )));
        assert!(!chunks.iter().any(|c| matches!(
            c,
            Chunk::ToolResult { output, .. } if output.contains("echo: hi")
        )));
    }

    #[tokio::test]
    async fn permission_hook_yolo_mode_runs_without_asking() {
        let (result, chunks) =
            record_agent(build_gated_agent(gated_turns(), PermissionMode::Yolo, None)).await;
        let response = result.expect("stream should succeed");
        assert!(response.content.contains("done after tool"));
        assert!(chunks.iter().any(|c| matches!(
            c,
            Chunk::ToolResult { output, .. } if output.contains("echo: hi")
        )));
    }

    fn base64_image(data: &str, media_type: Option<ImageMediaType>) -> AssistantContent {
        AssistantContent::Image(Image {
            data: DocumentSourceKind::Base64(data.to_string()),
            media_type,
            detail: None,
            additional_params: None,
        })
    }

    #[test]
    fn strip_internal_prefixes_removes_each_known_prefix() {
        assert_eq!(strip_internal_prefixes("CompletionError: boom"), "boom");
        assert_eq!(strip_internal_prefixes("ProviderError: boom"), "boom");
        assert_eq!(
            strip_internal_prefixes("Error sending request: boom"),
            "boom"
        );
        assert_eq!(strip_internal_prefixes("HTTP error: boom"), "boom");
        assert_eq!(
            strip_internal_prefixes(
                "CompletionError: ProviderError: Error sending request: HTTP error: boom"
            ),
            "boom"
        );
    }

    #[test]
    fn strip_internal_prefixes_keeps_text_without_known_prefix() {
        assert_eq!(strip_internal_prefixes("rate limited"), "rate limited");
        // Only leading prefixes are stripped; the marker below is mid-string.
        assert_eq!(
            strip_internal_prefixes("after HTTP error: boom"),
            "after HTTP error: boom"
        );
        assert_eq!(strip_internal_prefixes(""), "");
    }

    #[test]
    fn image_data_urls_converts_base64_with_media_type() {
        let content = vec![
            base64_image("aGk=", Some(ImageMediaType::JPEG)),
            base64_image("eHg=", None),
        ];
        assert_eq!(
            image_data_urls(&content),
            vec![
                "data:image/jpeg;base64,aGk=".to_string(),
                // Missing media type falls back to PNG.
                "data:image/png;base64,eHg=".to_string(),
            ]
        );
    }

    #[test]
    fn image_data_urls_passes_urls_through_ignoring_media_type() {
        let content = vec![AssistantContent::Image(Image {
            data: DocumentSourceKind::Url("https://example.test/a.png".to_string()),
            media_type: Some(ImageMediaType::PNG),
            detail: None,
            additional_params: None,
        })];
        assert_eq!(
            image_data_urls(&content),
            vec!["https://example.test/a.png".to_string()]
        );
    }

    #[test]
    fn image_data_urls_skips_non_image_content_and_other_sources() {
        let content = vec![
            AssistantContent::text("not an image"),
            AssistantContent::Image(Image {
                data: DocumentSourceKind::FileId("file-1".to_string()),
                media_type: Some(ImageMediaType::PNG),
                detail: None,
                additional_params: None,
            }),
            AssistantContent::Image(Image {
                data: DocumentSourceKind::Raw(vec![1, 2, 3]),
                media_type: None,
                detail: None,
                additional_params: None,
            }),
            base64_image("aGk=", Some(ImageMediaType::PNG)),
        ];
        assert_eq!(
            image_data_urls(&content),
            vec!["data:image/png;base64,aGk=".to_string()]
        );
    }

    #[tokio::test]
    async fn text_deltas_stream_in_order_and_aggregate() {
        let (result, chunks) = record(
            vec![vec![
                text_event("Hello"),
                text_event(", "),
                text_event("world"),
                final_event(),
            ]],
            false,
        )
        .await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.content, "Hello, world");
        assert_eq!(response.thinking_content, None);
        assert_eq!(response.tokens, None);
        assert_eq!(
            chunks,
            vec![
                Chunk::Text("Hello".into()),
                Chunk::Text(", ".into()),
                Chunk::Text("world".into()),
            ]
        );
    }

    #[tokio::test]
    async fn a_reply_cut_at_the_output_limit_is_marked_interrupted() {
        let (result, _) = record(
            vec![vec![text_event("Day 1: Santa Mon"), length_final_event()]],
            false,
        )
        .await;
        let response = result.expect("partial output is still returned");
        assert_eq!(response.content, "Day 1: Santa Mon");
        assert_eq!(response.interrupted.as_deref(), Some(OUTPUT_LIMIT_REACHED));

        let (result, _) = record(vec![vec![text_event("Done."), final_event()]], false).await;
        assert_eq!(result.expect("stream should succeed").interrupted, None);
    }

    #[tokio::test]
    async fn empty_text_deltas_are_not_forwarded() {
        let (result, chunks) = record(
            vec![vec![text_event(""), text_event("Hi"), final_event()]],
            false,
        )
        .await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.content, "Hi");
        assert_eq!(chunks, vec![Chunk::Text("Hi".into())]);
    }

    #[tokio::test]
    async fn reasoning_deltas_stream_and_become_thinking_content() {
        let (result, chunks) = record(
            vec![vec![
                reasoning_delta_event("r1", "Plan "),
                reasoning_delta_event("r1", "steps"),
                text_event("The answer"),
                final_event(),
            ]],
            false,
        )
        .await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.content, "The answer");
        assert_eq!(response.thinking_content, Some("Plan steps".to_string()));
        assert_eq!(
            chunks,
            vec![
                Chunk::Reasoning("Plan ".into()),
                Chunk::Reasoning("steps".into()),
                Chunk::Text("The answer".into()),
            ]
        );
    }

    #[tokio::test]
    async fn reasoning_block_replaces_forwarded_deltas_instead_of_duplicating() {
        // Deltas followed by a wire-sent restatement of the same block (the
        // Anthropic `content_block_stop` shape) must not double the text.
        let (result, chunks) = record(
            vec![vec![
                reasoning_delta_event("r1", "think "),
                reasoning_delta_event("r1", "twice"),
                reasoning_restatement_event("r1", "think twice"),
                text_event("Answer"),
                final_event(),
            ]],
            false,
        )
        .await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.thinking_content, Some("think twice".to_string()));
        assert_eq!(response.content, "Answer");
        assert_eq!(
            chunks,
            vec![
                Chunk::Reasoning("think ".into()),
                Chunk::Reasoning("twice".into()),
                Chunk::Text("Answer".into()),
            ]
        );
    }

    #[tokio::test]
    async fn reasoning_block_replaces_divergent_delta_text() {
        // A completed block whose text differs from its deltas supersedes
        // them in the aggregated thinking content.
        let (result, chunks) = record(
            vec![vec![
                reasoning_delta_event("r1", "par"),
                reasoning_restatement_event("r1", "partial final"),
                final_event(),
            ]],
            false,
        )
        .await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.thinking_content, Some("partial final".to_string()));
        assert_eq!(chunks, vec![Chunk::Reasoning("par".into())]);
    }

    #[tokio::test]
    async fn standalone_reasoning_blocks_stream_once_in_order() {
        let (result, chunks) = record(
            vec![vec![
                reasoning_block_event(
                    "r2",
                    ReasoningContent::Text {
                        text: "plain".to_string(),
                        signature: None,
                    },
                ),
                reasoning_block_event("r3", ReasoningContent::Summary("summed".to_string())),
                // Encrypted payloads carry no displayable text.
                reasoning_block_event("r4", ReasoningContent::Encrypted("opaque".to_string())),
                text_event("ok"),
                final_event(),
            ]],
            false,
        )
        .await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.thinking_content, Some("plainsummed".to_string()));
        assert_eq!(response.content, "ok");
        assert_eq!(
            chunks,
            vec![
                Chunk::Reasoning("plain".into()),
                Chunk::Reasoning("summed".into()),
                Chunk::Text("ok".into()),
            ]
        );
    }

    #[tokio::test]
    async fn reasoning_only_turn_returns_empty_content_with_thinking() {
        let (result, chunks) = record(
            vec![vec![
                reasoning_delta_event("r1", "only thoughts"),
                final_event(),
            ]],
            false,
        )
        .await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.content, "");
        assert_eq!(response.thinking_content, Some("only thoughts".to_string()));
        assert_eq!(chunks, vec![Chunk::Reasoning("only thoughts".into())]);
    }

    #[tokio::test]
    async fn tool_call_lifecycle_correlates_call_and_result_in_order() {
        let (result, chunks) = record(
            vec![
                vec![
                    text_event("Checking."),
                    tool_call_event("call-1", "echo", json!({"text": "hi"})),
                    final_event(),
                ],
                vec![text_event("Done"), final_event()],
            ],
            true,
        )
        .await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.content, "Checking.Done");
        assert_eq!(response.thinking_content, None);
        assert_eq!(
            chunks,
            vec![
                Chunk::Text("Checking.".into()),
                Chunk::ToolCall {
                    id: "call-1".into(),
                    call_id: Some("call-1".into()),
                    name: "echo".into(),
                    input: r#"{"text":"hi"}"#.into(),
                },
                Chunk::ToolResult {
                    id: "call-1".into(),
                    output: "echo: hi".into(),
                },
                Chunk::Text("Done".into()),
            ]
        );
    }

    #[tokio::test]
    async fn sequential_tool_calls_report_both_results_in_call_order() {
        let (result, chunks) = record(
            vec![
                vec![
                    tool_call_event("call-1", "echo", json!({"text": "first"})),
                    tool_call_event("call-2", "echo", json!({"text": "second"})),
                    final_event(),
                ],
                vec![text_event("after tools"), final_event()],
            ],
            true,
        )
        .await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.content, "after tools");
        assert_eq!(
            chunks,
            vec![
                Chunk::ToolCall {
                    id: "call-1".into(),
                    call_id: Some("call-1".into()),
                    name: "echo".into(),
                    input: r#"{"text":"first"}"#.into(),
                },
                Chunk::ToolCall {
                    id: "call-2".into(),
                    call_id: Some("call-2".into()),
                    name: "echo".into(),
                    input: r#"{"text":"second"}"#.into(),
                },
                Chunk::ToolResult {
                    id: "call-1".into(),
                    output: "echo: first".into(),
                },
                Chunk::ToolResult {
                    id: "call-2".into(),
                    output: "echo: second".into(),
                },
                Chunk::Text("after tools".into()),
            ]
        );
    }

    #[tokio::test]
    async fn decode_error_after_content_returns_partial_content() {
        let (result, chunks) = record(
            vec![vec![
                text_event("Partial answer"),
                error_event("error decoding response body: connection closed"),
            ]],
            false,
        )
        .await;
        let response = result.expect("partial content should be returned");
        assert_eq!(response.content, "Partial answer");
        assert_eq!(chunks, vec![Chunk::Text("Partial answer".into())]);
    }

    #[tokio::test]
    async fn non_decode_error_after_content_returns_partial_content() {
        let (result, chunks) = record(
            vec![vec![text_event("Hello"), error_event("rate limited")]],
            false,
        )
        .await;
        let response = result.expect("received content should be kept");
        assert_eq!(response.content, "Hello");
        assert_eq!(chunks, vec![Chunk::Text("Hello".into())]);
    }

    #[tokio::test]
    async fn provider_error_with_no_content_propagates_stripped_message() {
        let (result, chunks) = record(vec![vec![error_event("boom")]], false).await;
        let error = result.expect_err("empty stream after error should fail");
        // The "ProviderError: " wrapper is stripped for the user-facing error.
        assert_eq!(error.to_string(), "boom");
        assert!(chunks.is_empty());
    }

    #[tokio::test]
    async fn cancelled_token_stops_stream_after_current_chunk() {
        let token = CancellationToken::new();
        let cancel = token.clone();
        let mut chunks: Vec<Chunk> = Vec::new();
        let result = stream_agent(
            build_agent(
                vec![vec![
                    text_event("Hel"),
                    text_event("lo"),
                    text_event(" world"),
                    final_event(),
                ]],
                false,
            ),
            Message::user("test prompt"),
            Vec::new(),
            token,
            |payload, kind| {
                chunks.push(normalize(&payload, &kind));
                cancel.cancel();
                true
            },
            "test",
        )
        .await
        .expect("cancelled stream returns the content received so far");
        assert_eq!(chunks, vec![Chunk::Text("Hel".into())]);
        assert_eq!(result.content, "Hel");
    }

    #[tokio::test]
    async fn callback_false_stops_stream_with_partial_content() {
        let mut chunks: Vec<Chunk> = Vec::new();
        let result = stream_agent(
            build_agent(
                vec![vec![text_event("A"), text_event("B"), final_event()]],
                false,
            ),
            Message::user("test prompt"),
            Vec::new(),
            CancellationToken::new(),
            |payload, kind| {
                chunks.push(normalize(&payload, &kind));
                false
            },
            "test",
        )
        .await
        .expect("callback cancellation returns the content received so far");
        assert_eq!(chunks, vec![Chunk::Text("A".into())]);
        assert_eq!(result.content, "A");
    }

    #[tokio::test]
    async fn xml_thinking_tags_are_extracted_from_streamed_text() {
        let (result, chunks) = record(
            vec![vec![
                text_event("<think>hidden step</think>The answer"),
                final_event(),
            ]],
            false,
        )
        .await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.content, "The answer");
        assert_eq!(response.thinking_content, Some("hidden step".to_string()));
        assert_eq!(
            chunks,
            vec![Chunk::Text("<think>hidden step</think>The answer".into())]
        );
    }

    #[tokio::test]
    async fn api_reasoning_takes_precedence_over_xml_thinking() {
        let (result, _chunks) = record(
            vec![vec![
                reasoning_delta_event("r1", "model thoughts"),
                text_event("<think>xml thoughts</think>visible"),
                final_event(),
            ]],
            false,
        )
        .await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.content, "visible");
        assert_eq!(
            response.thinking_content,
            Some("model thoughts".to_string())
        );
    }

    #[tokio::test]
    async fn empty_stream_completes_with_empty_response() {
        let (result, chunks) = record(vec![vec![final_event()]], false).await;
        let response = result.expect("stream should succeed");
        assert_eq!(response.content, "");
        assert_eq!(response.thinking_content, None);
        assert!(chunks.is_empty());
    }
}
