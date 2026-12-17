//! Centralized prompt management for ChatShell
//!
//! This module contains all system prompts and prompt templates used throughout the application.

/// Default system prompt for assistant when none is specified
pub const DEFAULT_ASSISTANT_SYSTEM_PROMPT: &str =
    "You are a helpful, harmless, and honest AI assistant.";

/// System prompt for deciding whether web search is needed.
///
/// Deliberately terse: this runs before every tool-less search-enabled turn,
/// so verbosity is latency and tokens on the critical path. `reasoning` is
/// capped to one sentence by instruction and rendered in the UI only.
pub const SEARCH_DECISION_SYSTEM_PROMPT: &str = r#"Decide whether answering the user requires a web search. Do not use tools.

Rules:
- Search when the answer depends on current, local, or verifiable-fact information.
- Skip when the answer is stable general knowledge.
- If searching, write a short, specific query.

Reply with JSON only, no markdown fences:
{"reasoning": "<one short sentence>", "search_needed": true|false, "search_query": "<query or null>"}

Example: {"reasoning": "Current weather cannot be known without live data.", "search_needed": true, "search_query": "current weather in Paris"}"#;

/// System prompt fragment injected when skills are enabled
pub const SKILL_INSTRUCTIONS: &str = "When a task matches one of the available skills, \
use the `skill` tool to load its full instructions before proceeding.";

/// System prompt fragment injected when MCP tools are enabled
pub const MCP_INSTRUCTIONS: &str = "External tools are available from connected MCP servers. \
Use `mcp_schema` first to load a tool's definition and understand \
its parameters, then call `mcp_tool_use` to execute it. \
Pass both `server` and `tool` to each call. \
Resources a server lists in the `mcp_schema` catalog are read with \
`mcp_resource_read` (pass `server` and `uri`).";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_prompts_are_not_empty() {
        assert!(!DEFAULT_ASSISTANT_SYSTEM_PROMPT.is_empty());
        assert!(!SEARCH_DECISION_SYSTEM_PROMPT.is_empty());
        assert!(!SKILL_INSTRUCTIONS.is_empty());
        assert!(!MCP_INSTRUCTIONS.is_empty());
    }
}
