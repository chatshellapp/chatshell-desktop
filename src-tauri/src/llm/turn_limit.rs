//! The turn's last model call: when the model-call budget is about to run
//! out, the final call goes out with tools disabled and an instruction to
//! wrap up, so a long tool run ends on a summary instead of mid-task.

use std::future::Future;

use rig::agent::{
    AgentHook, CompletionCallAction, CompletionCallEvent, HookContext, InvalidToolCallAction,
    InvalidToolCallContext, ModelTurnAction, ModelTurnFinished, RequestPatch,
};
use rig::completion::Message;
use rig::message::{AssistantContent, ToolChoice};

/// System notice sent with the final model call of a turn.
pub const TURN_LIMIT_NOTICE: &str = "You have reached the maximum number of tool-call rounds \
for this reply, and tools are now disabled. Do not call any more tools. Write your final \
answer to the user now: summarize what you did and what you found, give the results you \
have so far, and list anything that is still unfinished along with how to continue it.";

/// Stop reason used when the model still asks for tools on the final call.
pub const TURN_LIMIT_STOP: &str = "turn limit reached";

/// Rig hook that turns the last call of a `max_turns` budget into a
/// tool-free summary call.
pub struct FinalCallHook {
    max_turns: usize,
}

impl FinalCallHook {
    /// `None` when the budget has no room for a tool round before the last
    /// call (a single-call turn is already tool-free in practice).
    pub fn for_budget(max_turns: usize) -> Option<Self> {
        (max_turns > 1).then_some(Self { max_turns })
    }

    fn is_final(&self, turn: usize) -> bool {
        turn >= self.max_turns
    }
}

impl AgentHook for FinalCallHook {
    fn on_completion_call(
        &self,
        _ctx: &HookContext,
        event: CompletionCallEvent<'_>,
    ) -> impl Future<Output = CompletionCallAction> + Send {
        let action = if self.is_final(event.turn) {
            tracing::warn!(
                "⏱️ Model-call limit ({}) reached: final call runs without tools",
                self.max_turns
            );
            // The tool definitions stay advertised (providers reject tool
            // history without them); `tool_choice: none` forbids new calls.
            // The notice leads the history so tool call/result pairs stay
            // adjacent; providers fold it into the system prompt.
            let history = std::iter::once(Message::system(TURN_LIMIT_NOTICE))
                .chain(event.history.iter().cloned());
            CompletionCallAction::patch(
                RequestPatch::new()
                    .tool_choice(ToolChoice::None)
                    .history(history),
            )
        } else {
            CompletionCallAction::continue_run()
        };
        async move { action }
    }

    /// Under `tool_choice: none` rig rejects a tool call as disallowed.
    /// On the final call that ends the turn on the text written so far.
    fn on_invalid_tool_call(
        &self,
        ctx: &HookContext,
        _event: &InvalidToolCallContext,
    ) -> impl Future<Output = Option<InvalidToolCallAction>> + Send {
        let action = self.is_final(ctx.turn()).then(|| {
            tracing::warn!("⏱️ Model asked for tools on the final call; ending the turn");
            InvalidToolCallAction::stop(TURN_LIMIT_STOP)
        });
        async move { action }
    }

    /// A provider that ignores `tool_choice` must not get its tools run
    /// past the budget: end the turn on whatever text it wrote.
    fn on_model_turn_finished(
        &self,
        _ctx: &HookContext,
        event: ModelTurnFinished<'_>,
    ) -> impl Future<Output = ModelTurnAction> + Send {
        let wants_tools = event
            .content
            .iter()
            .any(|content| matches!(content, AssistantContent::ToolCall(_)));
        let action = if self.is_final(event.turn) && wants_tools {
            tracing::warn!("⏱️ Model asked for tools on the final call; ending the turn");
            ModelTurnAction::Stop(TURN_LIMIT_STOP.to_string())
        } else {
            ModelTurnAction::Continue
        };
        async move { action }
    }
}
