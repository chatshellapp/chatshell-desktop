//! iCloud Drive transfer state of the sync artifact.
//!
//! A sync pass only reads and writes files in the local iCloud container;
//! moving them to and from the cloud is the system's job (`bird`). When the
//! system cannot transfer (for example the Mac's iCloud account cannot get
//! a CloudKit auth token), every pass still "succeeds" locally while no
//! peer ever sees this device's snapshot and this device never sees theirs
//! (incident 2026-12-05). This module asks Foundation for the per-file
//! ubiquity state of `snapshot.db.enc` so Settings and the log can say
//! "iCloud is not uploading" instead of reporting a clean pass.

use std::path::Path;
use std::time::{Duration, SystemTime};

use serde::Serialize;

/// How long a published snapshot may stay un-uploaded before it counts as
/// stalled. A healthy upload of a few MB finishes in seconds to a couple of
/// minutes; this leaves room for slow links and system throttling.
pub const UPLOAD_STALL_AFTER: Duration = Duration::from_secs(15 * 60);

/// A transfer problem the user should know about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ICloudTransferIssue {
    /// iCloud Drive reported an upload error for the snapshot.
    UploadFailed { detail: String },
    /// iCloud Drive reported a download error for the snapshot (a newer
    /// peer version exists but cannot be fetched).
    DownloadFailed { detail: String },
    /// The snapshot was written locally but has not reached iCloud.
    UploadStalled { minutes: u64 },
}

/// Ubiquity resource values of one file, as Foundation reports them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UbiquityState {
    pub is_ubiquitous: bool,
    pub uploaded: bool,
    pub upload_error: Option<String>,
    pub download_error: Option<String>,
}

/// Decide whether `state` is a problem. `age` is how long ago the local
/// file was last modified (`None` when unknown).
pub fn classify(state: &UbiquityState, age: Option<Duration>) -> Option<ICloudTransferIssue> {
    if !state.is_ubiquitous {
        return None;
    }
    if let Some(detail) = &state.upload_error {
        return Some(ICloudTransferIssue::UploadFailed {
            detail: detail.clone(),
        });
    }
    if let Some(detail) = &state.download_error {
        return Some(ICloudTransferIssue::DownloadFailed {
            detail: detail.clone(),
        });
    }
    match age {
        Some(age) if !state.uploaded && age >= UPLOAD_STALL_AFTER => {
            Some(ICloudTransferIssue::UploadStalled {
                minutes: age.as_secs() / 60,
            })
        }
        _ => None,
    }
}

/// Transfer problem of the sync artifact in `cloud_dir`, if any. `None`
/// when the artifact is absent, healthy, or the platform has no iCloud
/// Drive file state.
pub fn snapshot_transfer_issue(cloud_dir: &Path) -> Option<ICloudTransferIssue> {
    /// When this process first saw the snapshot waiting for upload, kept
    /// until an uploaded state is observed. Every publish rewrites the
    /// file, so its mtime alone would restart the stall clock on each pass
    /// (and on Force publish) while iCloud never uploads anything.
    static PENDING_SINCE: std::sync::Mutex<Option<SystemTime>> = std::sync::Mutex::new(None);

    let path = crate::sync_crypto_state::artifact_path(cloud_dir);
    let modified = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
    let state = ubiquity_state(&path)?;
    let now = SystemTime::now();
    let pending_since = PENDING_SINCE.lock().ok().and_then(|mut since| {
        if state.uploaded {
            *since = None;
        } else if since.is_none() {
            *since = Some(now);
        }
        *since
    });
    let age = earliest_pending(modified, pending_since, state.uploaded)
        .and_then(|start| now.duration_since(start).ok());
    classify(&state, age)
}

/// Earliest evidence that the snapshot has been waiting for upload: the
/// first observation of the pending state or the file's mtime, whichever
/// is older. `None` once uploaded.
fn earliest_pending(
    modified: Option<SystemTime>,
    pending_since: Option<SystemTime>,
    uploaded: bool,
) -> Option<SystemTime> {
    if uploaded {
        return None;
    }
    match (modified, pending_since) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    }
}

/// Log a transfer problem when it appears, changes, or clears. Called after
/// every pass; repeats of the same state stay quiet.
pub fn log_transfer_change(issue: &Option<ICloudTransferIssue>) {
    static LAST: std::sync::Mutex<Option<ICloudTransferIssue>> = std::sync::Mutex::new(None);
    let Ok(mut last) = LAST.lock() else {
        return;
    };
    // Stall minutes grow every pass; compare the kind only for stalls.
    let same = match (&*last, issue) {
        (
            Some(ICloudTransferIssue::UploadStalled { .. }),
            Some(ICloudTransferIssue::UploadStalled { .. }),
        ) => true,
        (a, b) => a == b,
    };
    if same {
        return;
    }
    match issue {
        Some(issue) => {
            tracing::warn!("iCloud Drive is not transferring the sync snapshot: {issue:?}")
        }
        None if last.is_some() => {
            tracing::info!("iCloud Drive transfer of the sync snapshot recovered")
        }
        None => {}
    }
    *last = issue.clone();
}

#[cfg(target_os = "macos")]
fn ubiquity_state(path: &Path) -> Option<UbiquityState> {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_foundation::{
        NSArray, NSError, NSNumber, NSString, NSURL, NSURLIsUbiquitousItemKey, NSURLResourceKey,
        NSURLUbiquitousItemDownloadingErrorKey, NSURLUbiquitousItemIsUploadedKey,
        NSURLUbiquitousItemUploadingErrorKey,
    };

    if !path.is_file() {
        return None;
    }
    let path_str = path.to_str()?;

    fn flag(value: Option<Retained<AnyObject>>) -> bool {
        value
            .and_then(|v| v.downcast::<NSNumber>().ok())
            .is_some_and(|n| n.boolValue())
    }

    fn error_text(value: Option<Retained<AnyObject>>) -> Option<String> {
        let err = value?.downcast::<NSError>().ok()?;
        Some(format!(
            "{} ({} {})",
            err.localizedDescription(),
            err.domain(),
            err.code()
        ))
    }

    objc2::rc::autoreleasepool(|_| {
        let url = NSURL::fileURLWithPath(&NSString::from_str(path_str));
        // Resource values are cached per NSURL instance; this one is fresh,
        // but clear anyway so a future reuse cannot read stale state.
        url.removeAllCachedResourceValues();
        // SAFETY: the keys are immutable Foundation constants.
        let (k_ubiq, k_uploaded, k_up_err, k_down_err): (
            &NSURLResourceKey,
            &NSURLResourceKey,
            &NSURLResourceKey,
            &NSURLResourceKey,
        ) = unsafe {
            (
                NSURLIsUbiquitousItemKey,
                NSURLUbiquitousItemIsUploadedKey,
                NSURLUbiquitousItemUploadingErrorKey,
                NSURLUbiquitousItemDownloadingErrorKey,
            )
        };
        let keys = NSArray::from_slice(&[k_ubiq, k_uploaded, k_up_err, k_down_err]);
        let values = match url.resourceValuesForKeys_error(&keys) {
            Ok(values) => values,
            Err(err) => {
                tracing::debug!(
                    "Reading iCloud state of the sync snapshot failed: {}",
                    err.localizedDescription()
                );
                return None;
            }
        };
        Some(UbiquityState {
            is_ubiquitous: flag(values.objectForKey(k_ubiq)),
            uploaded: flag(values.objectForKey(k_uploaded)),
            upload_error: error_text(values.objectForKey(k_up_err)),
            download_error: error_text(values.objectForKey(k_down_err)),
        })
    })
}

#[cfg(not(target_os = "macos"))]
fn ubiquity_state(_path: &Path) -> Option<UbiquityState> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(uploaded: bool) -> UbiquityState {
        UbiquityState {
            is_ubiquitous: true,
            uploaded,
            upload_error: None,
            download_error: None,
        }
    }

    #[test]
    fn uploaded_snapshot_is_healthy() {
        assert_eq!(
            classify(&state(true), Some(Duration::from_secs(86_400))),
            None
        );
    }

    #[test]
    fn fresh_pending_upload_is_not_yet_a_problem() {
        assert_eq!(classify(&state(false), Some(Duration::from_secs(60))), None);
    }

    #[test]
    fn old_pending_upload_is_stalled() {
        assert_eq!(
            classify(&state(false), Some(Duration::from_secs(20 * 60))),
            Some(ICloudTransferIssue::UploadStalled { minutes: 20 })
        );
    }

    #[test]
    fn unknown_age_never_reports_a_stall() {
        assert_eq!(classify(&state(false), None), None);
    }

    #[test]
    fn upload_error_wins_over_stall() {
        let mut s = state(false);
        s.upload_error = Some("auth".into());
        s.download_error = Some("down".into());
        assert_eq!(
            classify(&s, Some(Duration::from_secs(3600))),
            Some(ICloudTransferIssue::UploadFailed {
                detail: "auth".into()
            })
        );
    }

    #[test]
    fn download_error_is_reported() {
        let mut s = state(true);
        s.download_error = Some("down".into());
        assert_eq!(
            classify(&s, None),
            Some(ICloudTransferIssue::DownloadFailed {
                detail: "down".into()
            })
        );
    }

    #[test]
    fn non_ubiquitous_file_is_ignored() {
        let mut s = state(false);
        s.is_ubiquitous = false;
        s.upload_error = Some("x".into());
        assert_eq!(classify(&s, Some(Duration::from_secs(3600))), None);
    }

    #[test]
    fn rewrite_does_not_restart_the_stall_clock() {
        let first_seen = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000);
        let rewritten = first_seen + Duration::from_secs(600);
        assert_eq!(
            earliest_pending(Some(rewritten), Some(first_seen), false),
            Some(first_seen)
        );
        assert_eq!(
            earliest_pending(Some(rewritten), Some(first_seen), true),
            None
        );
        assert_eq!(
            earliest_pending(None, Some(first_seen), false),
            Some(first_seen)
        );
    }

    #[test]
    fn serializes_with_kind_tag() {
        let json =
            serde_json::to_value(ICloudTransferIssue::UploadStalled { minutes: 42 }).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "kind": "upload_stalled", "minutes": 42 })
        );
    }
}
