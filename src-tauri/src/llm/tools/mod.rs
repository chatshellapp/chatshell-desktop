//! Native tools for LLM agents
//!
//! This module provides tool implementations that can be used by rig agents.
//! Unlike MCP tools which are external, these are built-in tools that wrap
//! existing functionality.
//!
//! ## Usage
//!
//! Tools can be added to an agent using the agent builder:
//!
//! ```rust,ignore
//! let config = AgentConfig::new()
//!     .with_web_search()
//!     .with_web_fetch()
//!     .with_bash()
//!     .with_read()
//!     .with_edit()
//!     .with_write()
//!     .with_grep()
//!     .with_glob();
//! ```
//!
//! Or enable all built-in tools at once:
//!
//! ```rust,ignore
//! let config = AgentConfig::new()
//!     .with_builtin_tools();
//! ```

pub use chatshell_agent_core::tools::{
    AskUserTool, BashSessionManager, BashTool, EditTool, GlobTool, GrepTool,
    ImageQuestionResponder, KillShellTool, McpAuthFailureNotifier, McpProgressNotifier,
    McpResourceReadTool, McpSchemaTool, McpToolUseTool, ReadTool, SharedBashSession,
    SkillCatalogEntry, SkillTool, TempFileList, UrlByteFetcher, WriteTool,
};
mod image_question;
mod web_fetch;
mod web_search;

pub use image_question::VisionQuestionResponder;
pub use web_fetch::{HttpUrlByteFetcher, WebFetchArgs, WebFetchTool};
pub use web_search::{WebSearchArgs, WebSearchTool};
