//! Blob sidecar transport (ADR 02; ciphertext per ADR 04 §5). The
//! transport lives in core `blob_sync`, shared with iOS and Android; the
//! desktop adds the upload of its skill folders, which need its skill
//! roots.

use chatshell_agent_core::sync_crypto::CK_LEN;
use std::path::Path;

pub use chatshell_agent_core::blob_sync::{
    BLOB_DIR, GC_GRACE_SECS, ensure_referenced_blobs_uploaded, fetch_conversation_blobs,
    gc_orphan_blobs, sweep_stale_blob_temps,
};

/// Ship the files of ChatShell's own skills (one blob per manifest entry).
/// Same rules as attachments: content-addressed, verified, encrypted, and
/// uploaded before the snapshot that references them.
pub async fn ensure_skill_blobs_uploaded(
    db: &crate::db::Database,
    cloud_dir: &Path,
    roots: &crate::skills::SkillRoots,
    key: &[u8; CK_LEN],
) -> anyhow::Result<usize> {
    let mut items = Vec::new();
    for skill in db
        .live_skill_file_hashes()
        .await?
        .into_iter()
        .map(|(s, _)| s)
    {
        let Some(dir) = roots.skill_dir(crate::skills::SOURCE_USER, &skill.path) else {
            continue;
        };
        for file in &skill.files_manifest {
            let Ok(src) = crate::skills::safe_join(&dir, &file.path) else {
                continue;
            };
            items.push((
                format!("{}/{}", skill.path, file.path),
                src,
                file.hash.clone(),
            ));
        }
    }
    chatshell_agent_core::blob_sync::upload_blobs(cloud_dir, items, key)
}
