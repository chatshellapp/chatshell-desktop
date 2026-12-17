//! Centralized prompt management for ChatShell
//!
//! This module contains all system prompts and prompt templates used throughout the application.

/// Default system prompt for assistant when none is specified
pub const DEFAULT_ASSISTANT_SYSTEM_PROMPT: &str =
    "You are a helpful, harmless, and honest AI assistant.";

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
        assert!(!SKILL_INSTRUCTIONS.is_empty());
        assert!(!MCP_INSTRUCTIONS.is_empty());
    }
}
