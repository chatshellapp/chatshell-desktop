//! Agent streaming module for handling streaming chat responses.
//!
//! This module provides the streaming implementation for all agent types,
//! handling cancellation, error recovery, and thinking content parsing.

use anyhow::Result;
use futures::StreamExt;
use rig::agent::{Agent, MultiTurnStreamItem, StreamingError};
use rig::completion::{FinishReason, Message, PromptError};
use rig::message::{AssistantContent, DocumentSourceKind, Image, Reasoning};
use rig::prelude::StreamingChat;
use rig::streaming::{StreamedAssistantContent, StreamedUserContent};
use tokio_util::sync::CancellationToken;

use crate::llm::ChatResponse;
use crate::llm::common::{StreamChunkType, ToolCallInfo, ToolResultInfo};
use crate::llm::turn_limit::{self, FinalCallHook};
use crate::thinking_parser;

/// Reported as the turn's interruption when the model stopped because it
/// reached `max_tokens`: the saved reply is partial, and without this it
/// looks like a complete answer that simply ends mid-sentence.
pub const OUTPUT_LIMIT_REACHED: &str = "The response was cut off because it reached the output \
     token limit (max_tokens). Raise Max Tokens in the model parameters to allow longer replies.";

/// Model-call cap for a chat turn, the same on every platform. The last
/// call runs without tools and asks the model to summarize.
pub const MAX_TURNS: usize = 1000;

/// The run stopped because the model-call budget ran out: rig refused a
/// further call, or the final-call hook refused tools on the last one.
fn is_turn_limit_end(error: &StreamingError) -> bool {
    match error {
        StreamingError::Prompt(error) => match error.as_ref() {
            PromptError::MaxTurnsError { .. } => true,
            PromptError::PromptCancelled { reason, .. } => reason == turn_limit::TURN_LIMIT_STOP,
            _ => false,
        },
        StreamingError::Completion(_) => false,
    }
}

/// Strip internal error prefixes (e.g. "CompletionError: ProviderError: ") to
/// produce a cleaner user-facing message.
fn strip_internal_prefixes(error: &str) -> String {
    let mut s = error;
    for prefix in &[
        "CompletionError: ",
        "ProviderError: ",
        "Error sending request: ",
        "HTTP error: ",
    ] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest;
        }
    }
    s.to_string()
}

/// Extract inline assistant images as data URLs. rig 0.42 delivers generated
/// images inside the final aggregated response content rather than as a
/// dedicated stream variant.
fn image_data_urls(content: &[AssistantContent]) -> Vec<String> {
    content
        .iter()
        .filter_map(|item| match item {
            AssistantContent::Image(Image {
                data: DocumentSourceKind::Base64(b64),
                media_type,
                ..
            }) => {
                let mime = media_type
                    .as_ref()
                    .map(|mt| rig::message::MimeType::to_mime_type(mt).to_string())
                    .unwrap_or_else(|| "image/png".to_string());
                Some(format!("data:{mime};base64,{b64}"))
            }
            AssistantContent::Image(Image {
                data: DocumentSourceKind::Url(url),
                ..
            }) => Some(url.clone()),
            _ => None,
        })
        .collect()
}

/// Who reports a stream's errors.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamErrors {
    /// This function logs them at error level (chat turns).
    Log,
    /// The caller does: they arrive in the result and are logged here at
    /// debug only. For callers whose failures are routine and handled,
    /// such as the auto-mode judge's capability probe, which expects some
    /// request fields to be rejected.
    Caller,
}

/// Log a stream error at the level `errors` asks for.
macro_rules! stream_error {
    ($errors:expr, $($arg:tt)*) => {
        match $errors {
            StreamErrors::Log => tracing::error!($($arg)*),
            StreamErrors::Caller => tracing::debug!($($arg)*),
        }
    };
}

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

/// [`stream_agent`] with the error reporting chosen by the caller.
pub async fn stream_agent_with(
    agent: Agent,
    prompt: Message,
    chat_history: Vec<Message>,
    cancel_token: CancellationToken,
    callback: impl FnMut(String, StreamChunkType) -> bool + Send,
    log_prefix: &str,
    errors: StreamErrors,
) -> Result<ChatResponse> {
    stream_agent_capped(
        agent,
        prompt,
        chat_history,
        cancel_token,
        callback,
        log_prefix,
        errors,
        MAX_TURNS,
    )
    .await
}

/// [`stream_agent_with`] under a caller-chosen model-call cap.
#[allow(clippy::too_many_arguments)]
async fn stream_agent_capped(
    agent: Agent,
    prompt: Message,
    chat_history: Vec<Message>,
    cancel_token: CancellationToken,
    mut callback: impl FnMut(String, StreamChunkType) -> bool + Send,
    log_prefix: &str,
    errors: StreamErrors,
    max_turns: usize,
) -> Result<ChatResponse> {
    tracing::info!("🤖 [{}] Agent created, starting stream chat", log_prefix);

    let mut request = agent.stream_chat(prompt, chat_history).max_turns(max_turns);
    if let Some(hook) = FinalCallHook::for_budget(max_turns) {
        request = request.add_hook(hook);
    }
    let mut stream = request.await;

    let mut full_content = String::new();
    // Aggregated reasoning, kept per correlator id so a complete block can
    // supersede the deltas already forwarded for the same block (rig's
    // streaming contract) without duplicating the text.
    let mut reasoning_parts: Vec<(String, String)> = Vec::new();
    let mut cancelled = false;
    let mut consecutive_errors = 0;
    let mut is_reasoning = false;
    let mut last_error: Option<String> = None;
    // The error that ended the stream, if no item arrived after it. A
    // transient error followed by more output is recovered and cleared.
    let mut trailing_error: Option<String> = None;
    // The run's last model call stopped at the output-token limit.
    let mut output_limited = false;
    const MAX_CONSECUTIVE_ERRORS: u32 = 3;

    tracing::info!("📥 [{}] Processing stream...", log_prefix);

    // Process stream with cancellation support.
    // Use tokio::select! so cancellation takes effect immediately,
    // even while a tool call is executing inside stream.next().
    loop {
        let result = tokio::select! {
            biased;
            _ = cancel_token.cancelled() => {
                tracing::info!("🛑 [{}] Cancellation detected, stopping stream", log_prefix);
                cancelled = true;
                drop(stream);
                break;
            }
            item = stream.next() => {
                match item {
                    Some(r) => r,
                    None => break,
                }
            }
        };

        match result {
            Ok(MultiTurnStreamItem::StreamAssistantItem(StreamedAssistantContent::Text(text))) => {
                consecutive_errors = 0;
                trailing_error = None;
                // Detect transition from reasoning to text
                if is_reasoning {
                    is_reasoning = false;
                    tracing::info!("💡 [{}] Reasoning ended", log_prefix);
                }
                let text_str = &text.text;
                if !text_str.is_empty() {
                    full_content.push_str(text_str);

                    if !callback(text_str.to_string(), StreamChunkType::Text) {
                        tracing::info!("🛑 [{}] Callback signaled cancellation", log_prefix);
                        cancelled = true;
                        break;
                    }
                }
            }
            Ok(MultiTurnStreamItem::StreamAssistantItem(StreamedAssistantContent::Reasoning {
                reasoning: Reasoning { content, .. },
                id,
            })) => {
                consecutive_errors = 0;
                trailing_error = None;
                if !is_reasoning {
                    is_reasoning = true;
                    tracing::info!("💡 [{}] Reasoning started", log_prefix);
                }
                let reasoning_text: String = content
                    .iter()
                    .filter_map(|rc| match rc {
                        rig::message::ReasoningContent::Text { text, .. } => Some(text.as_str()),
                        rig::message::ReasoningContent::Summary(s) => Some(s.as_str()),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
                    .join("");
                if reasoning_text.is_empty() {
                    continue;
                }
                // A complete block supersedes the deltas already forwarded for
                // the same correlator id: replace the aggregated text instead
                // of appending it, and do not re-emit it to the callback —
                // every delta of the block was already delivered.
                if let Some(part) = reasoning_parts
                    .iter_mut()
                    .find(|(part_id, _)| part_id == &id)
                {
                    part.1 = reasoning_text;
                } else {
                    reasoning_parts.push((id.clone(), reasoning_text.clone()));

                    if !callback(reasoning_text, StreamChunkType::Reasoning) {
                        tracing::info!("🛑 [{}] Callback signaled cancellation", log_prefix);
                        cancelled = true;
                        break;
                    }
                }
            }
            Ok(MultiTurnStreamItem::StreamAssistantItem(StreamedAssistantContent::ToolCall {
                tool_call,
                ..
            })) => {
                consecutive_errors = 0;
                trailing_error = None;
                let tool_input = serde_json::to_string(&tool_call.function.arguments)
                    .unwrap_or_else(|_| "{}".to_string());

                tracing::info!(
                    "🔧 [{}] Tool call: {} (id: {})",
                    log_prefix,
                    tool_call.function.name,
                    tool_call.id
                );

                let call_id = tool_call
                    .provider
                    .as_ref()
                    .map(|provider| provider.call_id.to_string());
                let tool_info = ToolCallInfo {
                    id: tool_call.id.to_string(),
                    call_id,
                    tool_name: tool_call.function.name.clone(),
                    tool_input,
                };

                if !callback(String::new(), StreamChunkType::ToolCall(tool_info)) {
                    tracing::info!("🛑 [{}] Callback signaled cancellation", log_prefix);
                    cancelled = true;
                    break;
                }
            }
            Ok(MultiTurnStreamItem::StreamUserItem(StreamedUserContent::ToolResult {
                tool_result,
                ..
            })) => {
                consecutive_errors = 0;
                trailing_error = None;
                // Image blocks (rewritten from read results) persist as their
                // data lines, so history replay restores the same blocks.
                let content: Vec<_> = tool_result.content.iter().cloned().collect();
                let tool_output = chatshell_agent_core::tool_images::tool_result_text(&content);

                tracing::info!(
                    "📦 [{}] Tool result received (id: {}, {} chars)",
                    log_prefix,
                    tool_result.call,
                    tool_output.len()
                );

                let result_info = ToolResultInfo {
                    id: tool_result.call.to_string(),
                    tool_output,
                };

                if !callback(String::new(), StreamChunkType::ToolResult(result_info)) {
                    tracing::info!("🛑 [{}] Callback signaled cancellation", log_prefix);
                    cancelled = true;
                    break;
                }
            }
            Ok(MultiTurnStreamItem::FinalResponse(final_response)) => {
                consecutive_errors = 0;
                trailing_error = None;
                output_limited = final_response
                    .completion_calls()
                    .last()
                    .is_some_and(|call| call.finish_reason == Some(FinishReason::Length));
                if output_limited {
                    tracing::warn!(
                        "✂️ [{}] Response stopped at the output token limit (max_tokens)",
                        log_prefix
                    );
                }
                // Log final response usage if available
                let usage = final_response.usage();
                if usage.input_tokens > 0 || usage.output_tokens > 0 {
                    tracing::info!(
                        "📊 [{}] Usage: {} input, {} output tokens",
                        log_prefix,
                        usage.input_tokens,
                        usage.output_tokens
                    );
                }
                // Generated images arrive inside the final aggregated content.
                for data_url in image_data_urls(final_response.content()) {
                    tracing::info!(
                        "🖼️ [{}] Image received ({} bytes)",
                        log_prefix,
                        data_url.len()
                    );
                    if !callback(data_url.clone(), StreamChunkType::Image(data_url)) {
                        tracing::info!("🛑 [{}] Callback signaled cancellation", log_prefix);
                        cancelled = true;
                        break;
                    }
                }
            }
            Ok(MultiTurnStreamItem::StreamAssistantItem(
                StreamedAssistantContent::ReasoningDelta { id, reasoning, .. },
            )) => {
                consecutive_errors = 0;
                trailing_error = None;
                if !is_reasoning {
                    is_reasoning = true;
                    tracing::info!("💡 [{}] Reasoning started", log_prefix);
                }
                if !reasoning.is_empty() {
                    if let Some(part) = reasoning_parts
                        .iter_mut()
                        .find(|(part_id, _)| part_id == &id)
                    {
                        part.1.push_str(&reasoning);
                    } else {
                        reasoning_parts.push((id.clone(), reasoning.clone()));
                    }

                    if !callback(reasoning, StreamChunkType::Reasoning) {
                        tracing::info!("🛑 [{}] Callback signaled cancellation", log_prefix);
                        cancelled = true;
                        break;
                    }
                }
            }
            Ok(_) => {
                consecutive_errors = 0;
                trailing_error = None;
            }
            Err(e) if is_turn_limit_end(&e) && !full_content.is_empty() => {
                // The budget is spent: the turn ends on the text so far.
                // With no text at all it falls through and fails below.
                tracing::warn!(
                    "⏱️ [{}] Turn ended at the model-call limit ({})",
                    log_prefix,
                    max_turns
                );
                break;
            }
            Err(e) => {
                consecutive_errors += 1;
                let error_str = e.to_string();
                last_error = Some(strip_internal_prefixes(&error_str));
                trailing_error = last_error.clone();

                let is_decode_error = error_str.contains("decoding response body")
                    || error_str.contains("error reading a body")
                    || error_str.contains("connection")
                    || error_str.contains("stream");

                if is_decode_error && !full_content.is_empty() {
                    stream_error!(
                        errors,
                        "⚠️ [{}] Stream decode error after receiving content, treating as stream end: {}",
                        log_prefix,
                        error_str
                    );
                    break;
                }

                if consecutive_errors >= MAX_CONSECUTIVE_ERRORS {
                    stream_error!(
                        errors,
                        "❌ [{}] Too many consecutive stream errors ({}): {}",
                        log_prefix,
                        consecutive_errors,
                        error_str
                    );
                    if !full_content.is_empty() {
                        stream_error!(
                            errors,
                            "⚠️ [{}] Returning partial content ({} chars) due to stream errors",
                            log_prefix,
                            full_content.len()
                        );
                        break;
                    }
                    return Err(anyhow::anyhow!("{}", strip_internal_prefixes(&error_str)));
                }

                stream_error!(
                    errors,
                    "⚠️ [{}] Stream error ({}/{}), continuing: {}",
                    log_prefix,
                    consecutive_errors,
                    MAX_CONSECUTIVE_ERRORS,
                    error_str
                );
            }
        }
    }

    // If stream ended with no content and there were errors, return the error
    if full_content.is_empty()
        && !cancelled
        && let Some(err) = last_error
    {
        let clean_err = strip_internal_prefixes(&err);
        stream_error!(
            errors,
            "❌ [{}] Stream ended with no content after error(s), propagating: {}",
            log_prefix,
            clean_err
        );
        return Err(anyhow::anyhow!("{}", clean_err));
    }

    // Flatten the reasoning parts (in correlator order) into one text.
    let full_reasoning: String = reasoning_parts
        .iter()
        .map(|(_, text)| text.as_str())
        .collect();

    // Parse thinking content from XML tags in the text
    let parsed = thinking_parser::parse_thinking_content(&full_content);

    // Combine API-provided reasoning with XML-parsed thinking content
    let final_thinking = if !full_reasoning.is_empty() {
        Some(full_reasoning.trim().to_string())
    } else {
        parsed.thinking_content
    };

    // Handle case where reasoning was active when stream ended
    if is_reasoning {
        tracing::info!("💡 [{}] Reasoning ended", log_prefix);
    }

    let interrupted = if cancelled {
        None
    } else {
        trailing_error.or_else(|| output_limited.then(|| OUTPUT_LIMIT_REACHED.to_string()))
    };
    if cancelled {
        tracing::warn!("⚠️ [{}] Stream was cancelled", log_prefix);
    } else if let Some(err) = &interrupted {
        stream_error!(
            errors,
            "⚠️ [{}] Stream ended on an error after partial output: {}",
            log_prefix,
            err
        );
    } else {
        tracing::info!("✅ [{}] Stream completed successfully", log_prefix);
    }

    tracing::info!(
        "📊 [{}] Parsed content: {} chars, API reasoning: {} chars, final thinking: {}",
        log_prefix,
        parsed.content.len(),
        full_reasoning.len(),
        final_thinking.is_some()
    );
    Ok(ChatResponse {
        content: parsed.content,
        thinking_content: final_thinking,
        tokens: None,
        interrupted,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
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
    use rig::message::{ImageMediaType, ReasoningContent, ToolChoice};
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
        /// Every streamed request, in call order.
        requests: Arc<Mutex<Vec<CompletionRequest>>>,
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
            request: CompletionRequest,
        ) -> Result<StreamingCompletionResponse, CompletionError> {
            self.requests.lock().unwrap().push(request);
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
            requests: Arc::default(),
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
            requests: Arc::default(),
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
            requests: Arc::default(),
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

    /// Run a tool-enabled turn under a `max_turns` budget, returning the
    /// result, the callback chunks, and every request the model received.
    async fn record_capped(
        turns: Vec<Vec<MockEvent>>,
        max_turns: usize,
    ) -> (
        anyhow::Result<ChatResponse>,
        Vec<Chunk>,
        Vec<CompletionRequest>,
    ) {
        let requests = Arc::new(Mutex::new(Vec::new()));
        let model = ScriptedModel {
            turns: Arc::new(Mutex::new(turns.into())),
            requests: requests.clone(),
        };
        let mut chunks: Vec<Chunk> = Vec::new();
        let result = stream_agent_capped(
            AgentBuilder::new(model).tool(EchoTool).build(),
            Message::user("test prompt"),
            Vec::new(),
            CancellationToken::new(),
            |payload, kind| {
                chunks.push(normalize(&payload, &kind));
                true
            },
            "test",
            StreamErrors::Log,
            max_turns,
        )
        .await;
        let requests = requests.lock().unwrap().clone();
        (result, chunks, requests)
    }

    fn has_limit_notice(request: &CompletionRequest) -> bool {
        request.chat_history.iter().any(|message| {
            matches!(message, Message::System { content } if content == turn_limit::TURN_LIMIT_NOTICE)
        })
    }

    #[tokio::test]
    async fn final_call_at_the_limit_runs_without_tools_and_summarizes() {
        let (result, chunks, requests) = record_capped(
            vec![
                vec![
                    tool_call_event("call-1", "echo", json!({"text": "one"})),
                    final_event(),
                ],
                vec![text_event("Summary of the work"), final_event()],
            ],
            2,
        )
        .await;

        let response = result.expect("turn succeeds");
        assert_eq!(response.content, "Summary of the work");
        assert_eq!(response.interrupted, None);
        assert_eq!(
            chunks.last(),
            Some(&Chunk::Text("Summary of the work".into()))
        );

        assert_eq!(requests.len(), 2);
        assert_ne!(requests[0].tool_choice, Some(ToolChoice::None));
        assert!(!has_limit_notice(&requests[0]));
        assert_eq!(requests[1].tool_choice, Some(ToolChoice::None));
        assert!(has_limit_notice(&requests[1]));
        // Tool definitions stay advertised for the tool history.
        assert!(!requests[1].tools.is_empty());
    }

    #[tokio::test]
    async fn tools_requested_on_the_final_call_are_not_run() {
        let (result, chunks, _) = record_capped(
            vec![
                vec![
                    tool_call_event("call-1", "echo", json!({"text": "one"})),
                    final_event(),
                ],
                vec![
                    text_event("Partial summary"),
                    tool_call_event("call-2", "echo", json!({"text": "two"})),
                    final_event(),
                ],
            ],
            2,
        )
        .await;

        let response = result.expect("turn ends without an error");
        assert_eq!(response.content, "Partial summary");
        assert_eq!(response.interrupted, None);
        assert!(!chunks.iter().any(|chunk| matches!(
            chunk,
            Chunk::ToolResult { id, .. } if id == "call-2"
        )));
    }

    #[test]
    fn chat_turns_use_the_shared_cap() {
        assert_eq!(MAX_TURNS, 1000);
    }
}
