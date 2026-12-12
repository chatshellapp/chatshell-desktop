//! Per-tool progress from inside rig's tool execution.
//!
//! The hook lives in `chatshell_agent_core::conversation::progress` so every
//! host reports tool timing the same way; re-exported here for desktop.

pub use chatshell_agent_core::conversation::progress::{ToolProgressEvent, ToolProgressHook};
