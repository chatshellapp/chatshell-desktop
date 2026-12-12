// CJK-aware tokenizer for the local FTS message index, shared with the
// other platforms through `chatshell-agent-core` so `messages_fts` content
// and `MATCH` queries segment identically everywhere.

pub use chatshell_agent_core::tokenizer::{tokenize_for_search, tokenize_query};

/// Load the segmentation dictionary now, off the async runtime. It loads on
/// first use otherwise: the first message saved after launch waited 1.08 s
/// for it (debug build), on a runtime worker thread. Call once at startup;
/// a save that comes sooner waits only for the rest of the load.
pub fn warm_up() {
    std::thread::spawn(|| {
        let started = std::time::Instant::now();
        let _ = tokenize_for_search("warm up");
        tracing::info!(
            "🔤 [tokenizer] Search tokenizer ready in {:.0} ms",
            started.elapsed().as_secs_f64() * 1000.0
        );
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn warming_up_leaves_tokenizing_unchanged() {
        warm_up();
        // A save racing the warm-up waits for the same dictionary
        assert_eq!(tokenize_for_search("hello world"), "hello world");
    }
}
