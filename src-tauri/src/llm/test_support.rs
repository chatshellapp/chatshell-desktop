//! Offline scripted models for the streaming and agent-builder tests,
//! built on rig's mock completion model.

use std::convert::Infallible;

use rig::__core::test_utils::{MockCompletionModel, MockError, MockStreamEvent, mock_final};
use rig::completion::{FinishReason, Usage};
use rig::tool::{Tool, ToolContext};
use serde::Deserialize;
use serde_json::json;

/// One scripted provider event, yielded by the scripted model in order.
pub type MockEvent = MockStreamEvent;

/// Deterministic offline completion model: each streamed model call
/// consumes the next scripted call; being called more times than scripted
/// fails the call. Clones share the script and the recorded requests
/// (`requests()`).
pub type ScriptedModel = MockCompletionModel;

pub fn scripted_model(calls: Vec<Vec<MockEvent>>) -> ScriptedModel {
    MockCompletionModel::from_stream_turns(calls)
}

/// A model answering one unary call with "ok", recording the request.
pub fn recording_model() -> ScriptedModel {
    MockCompletionModel::text("ok")
}

pub fn text_event(text: &str) -> MockEvent {
    MockStreamEvent::text(text)
}

pub fn reasoning_delta_event(id: &str, text: &str) -> MockEvent {
    MockStreamEvent::reasoning_delta_with_id(id, text)
}

/// A whole reasoning block restating the part streamed under `id`: the
/// shape Anthropic emits at `content_block_stop` after thinking deltas.
pub fn reasoning_restatement_event(id: &str, text: &str) -> MockEvent {
    reasoning_block_event(id, text)
}

/// A standalone whole reasoning block.
pub fn reasoning_block_event(id: &str, text: &str) -> MockEvent {
    MockStreamEvent::Reasoning {
        id: id.to_string(),
        text: text.to_string(),
    }
}

pub fn tool_call_event(call_id: &str, name: &str, arguments: serde_json::Value) -> MockEvent {
    MockStreamEvent::ToolCall {
        id: call_id.to_string(),
        name: name.to_string(),
        arguments,
        call_id: Some(call_id.to_string()),
    }
}

pub fn final_event() -> MockEvent {
    MockStreamEvent::FinalResponse(mock_final(Usage::default()))
}

pub fn length_final_event() -> MockEvent {
    let mut finish = mock_final(Usage::default());
    finish.reason = Some(FinishReason::Length);
    MockStreamEvent::FinalResponse(finish)
}

pub fn error_event(message: &str) -> MockEvent {
    MockStreamEvent::Error(MockError::provider(message))
}

#[derive(Deserialize)]
pub struct EchoArgs {
    pub text: String,
}

/// Minimal registered tool whose result ("echo: <text>") is recognizable.
pub struct EchoTool;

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

    async fn call(&self, _context: &mut ToolContext, args: EchoArgs) -> Result<String, Infallible> {
        Ok(format!("echo: {}", args.text))
    }
}

/// The `messages` array the OpenAI Chat Completions wire encodes for a
/// streamed request carrying `history`.
pub fn chat_completions_messages(
    history: Vec<std::sync::Arc<rig::completion::Message>>,
) -> Vec<serde_json::Value> {
    use rig::wire::{Operation, Wire};
    let wire = rig::providers::openai::OpenAIConfig::new("sk-test".to_string()).chat("m");
    let mut request = rig::completion::CompletionRequest::new("unused");
    request.chat_history = history;
    let request = rig::operation::Completion::prepare(request, &wire.describe())
        .expect("the request prepares");
    let encoded = wire
        .encode(request, rig::wire::Mode::Streaming)
        .expect("the request encodes");
    let rig::wire::Body::Bytes(bytes) = encoded.request.body() else {
        panic!("the body is JSON");
    };
    let body: serde_json::Value = serde_json::from_slice(bytes).expect("the body is JSON");
    body["messages"]
        .as_array()
        .expect("a messages array")
        .clone()
}
