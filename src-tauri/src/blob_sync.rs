//! Blob sidecar transport (ADR 02; ciphertext per ADR 04 §5). The
//! transport lives in core `blob_sync`, shared with iOS and Android; skill
//! folder uploads are core's `skill_dirs::ensure_skill_blobs_uploaded`.

pub use chatshell_agent_core::blob_sync::{
    BLOB_DIR, GC_GRACE_SECS, ensure_referenced_blobs_uploaded, fetch_conversation_blobs,
    gc_orphan_blobs, sweep_stale_blob_temps,
};
