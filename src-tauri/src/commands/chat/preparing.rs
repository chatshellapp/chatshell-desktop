//! What a turn is preparing before its request goes out, for the turn
//! header. Only steps that can take noticeable time are reported; the
//! frontend shows one after it has run for a moment, so fast sends never
//! show any text.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};

/// A preparation step that may hold up the request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "step", rename_all = "snake_case")]
pub(crate) enum PreparingStep {
    /// Storing and reading the attachments sent with the message.
    Attachments { count: usize },
    /// Connecting to (or checking) these MCP servers, by display name; the
    /// list shrinks as servers become ready.
    Mcp { servers: Vec<String> },
}

/// Report the step now running for `conversation_id` (`None`: nothing is
/// being prepared any more) as the `turn-preparing` event.
pub(crate) fn emit_preparing<R: Runtime>(
    app: &AppHandle<R>,
    conversation_id: &str,
    step: Option<PreparingStep>,
) {
    let _ = app.emit(
        "turn-preparing",
        serde_json::json!({
            "conversation_id": conversation_id,
            "preparing": step,
        }),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_serialize_with_their_kind() {
        assert_eq!(
            serde_json::to_value(PreparingStep::Attachments { count: 3 }).unwrap(),
            serde_json::json!({ "step": "attachments", "count": 3 })
        );
        assert_eq!(
            serde_json::to_value(PreparingStep::Mcp {
                servers: vec!["Context7".into()]
            })
            .unwrap(),
            serde_json::json!({ "step": "mcp", "servers": ["Context7"] })
        );
    }
}
