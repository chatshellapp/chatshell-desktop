//! Chat message building for LLM requests
//!
//! Constructs the chat message array including system prompt, history, and current user message.
//! For assistant messages with tool calls, the full tool call chain is reconstructed:
//! assistant(tool_calls) -> tool(result) -> ... -> assistant(final text).

use super::AppState;
use super::attachment_processing::{self, StoredFile};
use crate::llm::{self, ChatMessage, ToolCallData};
use crate::prompts;
use chatshell_agent_core::attachment_projection::{self as ap, Projection};
use chatshell_agent_core::request_history::{BashPath, HistoryOptions, build_request_history};
use chatshell_agent_core::types::{ChatMessage as CoreChatMessage, MessageRole as CoreMessageRole};
use std::collections::HashMap;

/// One attachment listed in the manifest sent to the model, with where the
/// app stored it.
struct ManifestAttachment {
    entry: ap::ManifestEntry,
    /// Attachments-relative storage path (not rendered).
    storage_path: String,
}

impl std::ops::Deref for ManifestAttachment {
    type Target = ap::ManifestEntry;

    fn deref(&self) -> &ap::ManifestEntry {
        &self.entry
    }
}

pub(crate) use ap::has_text_layer;

/// Binary attachments without usable text (Office containers, scanned
/// PDFs): only the read tool can open them.
fn is_opaque_binary(file: &llm::FileData) -> bool {
    file.bytes.is_some() && !has_text_layer(&file.content)
}

fn is_pdf(file: &llm::FileData) -> bool {
    file.media_type.eq_ignore_ascii_case("application/pdf")
}

fn is_video(file: &llm::FileData) -> bool {
    file.media_type.to_ascii_lowercase().starts_with("video/")
}

/// Where data-file attachments are copied so bash can compute over them:
/// the attachments store itself is a private read root.
pub(crate) struct BashCopies<'a> {
    pub attachments_dir: &'a std::path::Path,
    pub target_dir: &'a std::path::Path,
}

impl BashCopies<'_> {
    /// Copy `storage_path` (named `name`) into the target directory, once.
    fn copy(&self, storage_path: &str, name: &str) -> Option<String> {
        let source = self.attachments_dir.join(storage_path);
        let stem = std::path::Path::new(storage_path)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("file");
        let prefix: String = stem.chars().take(8).collect();
        let safe_name: String = name
            .chars()
            .map(|c| {
                if c == '/' || c == '\\' || c.is_control() {
                    '_'
                } else {
                    c
                }
            })
            .collect();
        let target = self.target_dir.join(format!("{prefix}-{safe_name}"));
        let current = std::fs::metadata(&target).ok().map(|m| m.len());
        let wanted = std::fs::metadata(&source).ok()?.len();
        if current != Some(wanted) {
            std::fs::create_dir_all(self.target_dir).ok()?;
            if let Err(e) = std::fs::copy(&source, &target) {
                tracing::warn!("📎 [attachment] Could not copy {} for bash: {}", name, e);
                return None;
            }
        }
        Some(target.to_string_lossy().into_owned())
    }

    fn apply(&self, entries: &mut [ManifestAttachment]) {
        for entry in entries
            .iter_mut()
            .filter(|e| ap::is_data_file(&e.entry.name))
        {
            entry.entry.bash_path = self.copy(&entry.storage_path, &entry.entry.name);
        }
    }
}

fn render_attachment_manifest(entries: &[ManifestAttachment]) -> String {
    let entries: Vec<ap::ManifestEntry> = entries.iter().map(|e| e.entry.clone()).collect();
    ap::render_manifest(&entries)
}

fn attachment_projection_plan(files: &[llm::FileData], read_available: bool) -> Vec<Projection> {
    let plan_files: Vec<ap::PlanFile<'_>> = files
        .iter()
        .map(|file| ap::PlanFile {
            name: &file.name,
            content: &file.content,
            opaque: is_opaque_binary(file),
        })
        .collect();
    ap::plan(&plan_files, read_available)
}

/// Split the current turn's files into inline content and lazy manifests.
/// Inlining falls back on the original behavior when the read tool is not
/// available, or when a large file could not be persisted.
fn project_file_attachments(
    reference: &dyn Fn(&str) -> Option<String>,
    files: &[llm::FileData],
    stored_files: &[Option<StoredFile>],
    read_available: bool,
) -> (Vec<llm::FileData>, Vec<ManifestAttachment>) {
    let plan = attachment_projection_plan(files, read_available);
    let mut inline = Vec::new();
    let mut manifest = Vec::new();

    for (index, file) in files.iter().enumerate() {
        let stored_path = stored_files
            .get(index)
            .and_then(|stored| stored.as_ref())
            .and_then(|stored| reference(&stored.storage_path));

        if plan[index] != Projection::Inline
            && let Some(path) = stored_path
        {
            let binary = file.bytes.as_ref();
            let preview = match plan[index] {
                Projection::Head { lines, total_lines } => {
                    inline.push(llm::FileData {
                        name: file.name.clone(),
                        content: ap::head_content(
                            &file.content,
                            &path,
                            is_pdf(file),
                            lines,
                            total_lines,
                        ),
                        media_type: file.media_type.clone(),
                        bytes: None,
                    });
                    None
                }
                _ if is_opaque_binary(file) => None,
                _ => Some(ap::manifest_preview(&file.name, &file.content)),
            };
            manifest.push(ManifestAttachment {
                entry: ap::ManifestEntry {
                    name: file.name.clone(),
                    mime_type: file.media_type.clone(),
                    size: binary.map(Vec::len).unwrap_or_else(|| file.content.len()) as u64,
                    path,
                    preview,
                    bash_path: None,
                    note: if is_pdf(file) && is_opaque_binary(file) {
                        Some(ap::scanned_pdf_note(0))
                    } else if is_video(file) {
                        Some(ap::VIDEO_NOTE.to_string())
                    } else {
                        None
                    },
                },
                storage_path: stored_files[index]
                    .as_ref()
                    .map(|stored| stored.storage_path.clone())
                    .unwrap_or_default(),
            });
            continue;
        }

        // A binary document the model cannot open would otherwise vanish
        // from the prompt; say so instead of silently dropping it.
        if is_opaque_binary(file) {
            inline.push(llm::FileData {
                name: file.name.clone(),
                content: ap::unreadable_document_note(&file.name, &file.media_type),
                media_type: "text/plain".to_string(),
                bytes: None,
            });
            continue;
        }

        inline.push(file.clone());
    }

    (inline, manifest)
}

/// Build chat messages for LLM request
///
/// # Arguments
/// * `context_message_count` - Optional limit on number of history messages to include.
///   - `None` or negative value: include all history
///   - `Some(n)` where n > 0: include only the last n messages
#[allow(clippy::too_many_arguments)]
pub async fn build_chat_messages(
    state: &AppState,
    conversation_id: &str,
    user_message_id: &str,
    processed_content: &str,
    user_prompt: &Option<String>,
    system_prompt: &Option<String>,
    include_history: bool,
    user_images: &[attachment_processing::ParsedImage],
    user_files: &[llm::FileData],
    stored_files: &[Option<StoredFile>],
    read_available: bool,
    bash_copies: Option<&BashCopies<'_>>,
    context_message_count: Option<i64>,
) -> Vec<ChatMessage> {
    let attachment_reference = crate::storage::attachment_reference;

    let base_prompt = system_prompt
        .clone()
        .unwrap_or_else(|| prompts::DEFAULT_ASSISTANT_SYSTEM_PROMPT.to_string());

    let system_prompt_content = base_prompt;

    let mut chat_messages = vec![ChatMessage {
        role: "system".to_string(),
        content: system_prompt_content,
        images: vec![],
        files: vec![],
        tool_calls: vec![],
        tool_call_id: None,
        tool_result_call_id: None,
        reasoning_content: None,
    }];

    // History before this turn, built by the core (compaction boundary,
    // context window, attachment manifests, tool replay, pruning) the same
    // way the mobile apps build it.
    if include_history {
        let bash_path = |storage_path: &str, name: &str| {
            bash_copies.and_then(|copies| copies.copy(storage_path, name))
        };
        let options = HistoryOptions {
            user_message_id,
            context_message_count,
            read_available,
            reference: &attachment_reference,
            bash_path: bash_copies.is_some().then_some(&bash_path as BashPath<'_>),
        };
        let history = build_request_history(&state.db, conversation_id, &options).await;
        chat_messages.extend(
            history
                .messages
                .into_iter()
                .map(|message| chat_message(message, &history.tool_outputs)),
        );
    }

    let (llm_files, mut manifest_entries) = project_file_attachments(
        &attachment_reference,
        user_files,
        stored_files,
        read_available,
    );
    let mut final_user_content = if let Some(prompt) = user_prompt {
        format!("{}\n\n{}", prompt, processed_content)
    } else {
        processed_content.to_string()
    };
    if let Some(copies) = bash_copies {
        copies.apply(&mut manifest_entries);
    }
    let manifest = render_attachment_manifest(&manifest_entries);
    if !manifest.is_empty() {
        final_user_content.push_str("\n\n");
        final_user_content.push_str(&manifest);
    }

    let llm_images: Vec<llm::ImageData> = user_images.iter().map(|img| img.data.clone()).collect();

    chat_messages.push(ChatMessage {
        role: "user".to_string(),
        content: final_user_content,
        images: llm_images,
        files: llm_files,
        tool_calls: vec![],
        tool_call_id: None,
        tool_result_call_id: None,
        reasoning_content: None,
    });

    chat_messages
}

/// A core history message as the desktop request type; replayed tool
/// calls carry their stored output.
fn chat_message(message: CoreChatMessage, tool_outputs: &HashMap<String, String>) -> ChatMessage {
    ChatMessage {
        role: match message.role {
            CoreMessageRole::System => "system",
            CoreMessageRole::User => "user",
            CoreMessageRole::Assistant => "assistant",
            CoreMessageRole::Tool => "tool",
        }
        .to_string(),
        content: message.content,
        images: message
            .images
            .into_iter()
            .map(|image| llm::ImageData {
                base64: image.base64,
                media_type: image.media_type,
            })
            .collect(),
        files: vec![],
        tool_calls: message
            .tool_calls
            .into_iter()
            .map(|tc| ToolCallData {
                tool_output: tool_outputs.get(&tc.id).cloned(),
                id: tc.id,
                call_id: tc.call_id,
                tool_name: tc.name,
                tool_input: tc.arguments_json,
            })
            .collect(),
        tool_call_id: message.tool_call_id,
        tool_result_call_id: message.tool_result_call_id,
        reasoning_content: message.reasoning_content,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file_data(name: &str, chars: usize) -> llm::FileData {
        llm::FileData {
            name: name.to_string(),
            content: "x".repeat(chars),
            media_type: "text/plain".to_string(),
            bytes: None,
        }
    }

    #[test]
    fn small_attachments_inline_and_large_ones_manifest() {
        let files = vec![
            file_data("small.txt", 400),
            file_data("large.txt", ap::INLINE_TOKENS * 4 + 4),
        ];

        let plan = attachment_projection_plan(&files, true);
        // One giant line has no line-bounded head: manifest only.
        assert_eq!(plan, vec![Projection::Inline, Projection::Manifest]);
    }

    #[test]
    fn cjk_attachment_uses_conservative_token_estimate() {
        let files = vec![llm::FileData {
            name: "cjk.txt".to_string(),
            content: format!(
                "{}{}{}",
                "汉".repeat(3_000),
                "あ".repeat(3_000),
                "한".repeat(3_000),
            ),
            media_type: "text/plain".to_string(),
            bytes: None,
        }];

        let plan = attachment_projection_plan(&files, true);
        assert_eq!(plan, vec![Projection::Manifest]);
    }

    #[test]
    fn read_unavailable_inlines_large_attachments() {
        let files = vec![file_data("large.txt", ap::INLINE_TOKENS * 8)];

        let plan = attachment_projection_plan(&files, false);
        assert_eq!(plan, vec![Projection::Inline]);
    }

    #[test]
    fn binary_documents_always_manifest_without_a_text_preview() {
        let files = vec![llm::FileData {
            name: "report.docx".to_string(),
            content: String::new(),
            media_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                .to_string(),
            bytes: Some(vec![1, 2, 3, 4]),
        }];

        assert_eq!(
            attachment_projection_plan(&files, true),
            vec![Projection::Manifest]
        );

        let stored = vec![Some(StoredFile {
            storage_path: "files/hash.docx".to_string(),
        })];
        let (inline, manifest) =
            project_file_attachments(&crate::storage::attachment_reference, &files, &stored, true);

        assert!(inline.is_empty());
        assert_eq!(manifest.len(), 1);
        assert_eq!(manifest[0].size, 4);
        assert!(manifest[0].preview.is_none(), "binary has no text preview");
    }

    #[test]
    fn binary_documents_without_read_tool_leave_a_visible_note() {
        let files = vec![llm::FileData {
            name: "report.docx".to_string(),
            content: String::new(),
            media_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                .to_string(),
            bytes: Some(vec![1, 2, 3]),
        }];

        let (inline, manifest) = project_file_attachments(&|_| None, &files, &[None], false);

        assert!(manifest.is_empty());
        assert_eq!(inline.len(), 1);
        assert!(inline[0].content.contains("read tool is not available"));
        assert!(inline[0].bytes.is_none());
    }

    #[test]
    fn total_inline_budget_moves_later_attachments_to_manifest() {
        // 4k tokens each: the first four fit the 16k total, the fifth does not.
        let files: Vec<_> = (0..5)
            .map(|i| file_data(&format!("part-{i}.txt"), 16_000))
            .collect();

        let plan = attachment_projection_plan(&files, true);
        assert_eq!(
            plan,
            vec![
                Projection::Inline,
                Projection::Inline,
                Projection::Inline,
                Projection::Inline,
                Projection::Manifest
            ]
        );
    }

    fn lines_file(name: &str, lines: usize) -> llm::FileData {
        llm::FileData {
            name: name.to_string(),
            content: (1..=lines)
                .map(|i| format!("line {i:05} of the attached log file"))
                .collect::<Vec<_>>()
                .join("\n"),
            media_type: "text/plain".to_string(),
            bytes: None,
        }
    }

    #[test]
    fn over_budget_text_inlines_its_head_with_an_offset_pointer() {
        // ~10 tokens per line: 5000 lines is ~50k tokens.
        let files = vec![lines_file("app.log", 5_000)];
        let plan = attachment_projection_plan(&files, true);
        let Projection::Head { lines, total_lines } = plan[0] else {
            panic!("expected a head projection: {plan:?}");
        };
        assert_eq!(total_lines, 5_000);
        assert!(lines > 100 && lines < 1_000, "{lines}");

        let stored = vec![Some(StoredFile {
            storage_path: "files/hash.log".to_string(),
        })];
        let (inline, manifest) =
            project_file_attachments(&crate::storage::attachment_reference, &files, &stored, true);
        assert_eq!(inline.len(), 1);
        assert!(inline[0].content.starts_with("line 00001"));
        assert!(
            inline[0].content.ends_with(&format!(
                "Continue with the read tool: path \"attachment://hash.log\", offset={}.]",
                lines + 1
            )),
            "{}",
            &inline[0].content[inline[0].content.len() - 200..]
        );
        assert!(
            !inline[0]
                .content
                .contains(&format!("line {:05} ", lines + 1))
        );
        assert_eq!(manifest.len(), 1);
        assert!(
            manifest[0].preview.is_none(),
            "the head replaces the preview"
        );
    }

    #[test]
    fn partial_heads_share_the_total_budget() {
        // The first head takes 4k tokens; three more heads fit the 16k
        // total; nothing meaningful remains for a fifth.
        let files: Vec<_> = (0..5)
            .map(|i| lines_file(&format!("log-{i}.txt"), 5_000))
            .collect();
        let plan = attachment_projection_plan(&files, true);
        assert!(matches!(plan[0], Projection::Head { .. }));
        assert!(matches!(plan[3], Projection::Head { .. }));
        assert_eq!(plan[4], Projection::Manifest);
    }

    #[test]
    fn pdf_pointers_name_pages_instead_of_line_offsets() {
        let note = ap::continuation_note("attachment://doc.pdf", true, 10, 99);
        assert!(note.contains("\"pages\""), "{note}");
        assert!(!note.contains("offset="), "{note}");
    }

    #[test]
    fn data_files_stay_out_of_context_and_get_a_bash_copy() {
        let csv: String = std::iter::once("id,amount\n".to_string())
            .chain((0..2_000).map(|i| format!("{i},{}\n", i * 3)))
            .collect();
        let files = vec![
            llm::FileData {
                name: "sales.csv".to_string(),
                content: csv.clone(),
                media_type: "text/csv".to_string(),
                bytes: None,
            },
            llm::FileData {
                name: "tiny.csv".to_string(),
                content: "a,b\n1,2\n".to_string(),
                media_type: "text/csv".to_string(),
                bytes: None,
            },
        ];
        assert_eq!(
            attachment_projection_plan(&files, true),
            vec![Projection::Manifest, Projection::Inline]
        );

        let dir = tempfile::tempdir().unwrap();
        let attachments = dir.path().join("attachments");
        std::fs::create_dir_all(attachments.join("files")).unwrap();
        std::fs::write(attachments.join("files/abcdef0123.csv"), &csv).unwrap();
        let stored = vec![
            Some(StoredFile {
                storage_path: "files/abcdef0123.csv".to_string(),
            }),
            None,
        ];
        let (inline, mut manifest) =
            project_file_attachments(&crate::storage::attachment_reference, &files, &stored, true);
        assert_eq!(inline.len(), 1, "only the tiny file inlines");
        let target = dir.path().join("scratch/attachments");
        BashCopies {
            attachments_dir: &attachments,
            target_dir: &target,
        }
        .apply(&mut manifest);

        let bash_path = manifest[0].bash_path.clone().expect("copied for bash");
        assert!(bash_path.ends_with("abcdef01-sales.csv"), "{bash_path}");
        assert_eq!(std::fs::read_to_string(&bash_path).unwrap(), csv);
        let preview = manifest[0].preview.clone().unwrap();
        assert!(preview.starts_with("id,amount\n0,0"), "{preview}");
        assert_eq!(preview.lines().count(), 8);
        let rendered = render_attachment_manifest(&manifest);
        assert!(rendered.contains("bash_path="), "{rendered}");
    }

    fn pdf_file(text: &str) -> llm::FileData {
        llm::FileData {
            name: "report.pdf".to_string(),
            content: text.to_string(),
            media_type: "application/pdf".to_string(),
            bytes: Some(b"%PDF-1.7 ...".to_vec()),
        }
    }

    #[test]
    fn pdfs_with_a_text_layer_project_their_text() {
        let files = vec![pdf_file(&"Quarterly revenue grew. ".repeat(20))];
        assert_eq!(
            attachment_projection_plan(&files, true),
            vec![Projection::Inline]
        );
    }

    #[test]
    fn scanned_pdfs_get_a_manifest_note_about_page_images() {
        // A page number is not a text layer.
        let files = vec![pdf_file("  1  ")];
        assert!(!has_text_layer(&files[0].content));
        assert_eq!(
            attachment_projection_plan(&files, true),
            vec![Projection::Manifest]
        );
        let stored = vec![Some(StoredFile {
            storage_path: "files/scan.pdf".to_string(),
        })];
        let (inline, manifest) =
            project_file_attachments(&crate::storage::attachment_reference, &files, &stored, true);
        assert!(inline.is_empty());
        let rendered = render_attachment_manifest(&manifest);
        assert!(
            rendered.contains("note=\"no text layer (scanned)"),
            "{rendered}"
        );
        assert!(rendered.contains("attachment://scan.pdf"), "{rendered}");
    }

    #[test]
    fn manifest_escapes_xml_attributes() {
        let entries = vec![ManifestAttachment {
            entry: ap::ManifestEntry {
                name: "a&b\"<c>.pdf".to_string(),
                mime_type: "application/pdf".to_string(),
                size: 10,
                path: "/tmp/a&b\".txt".to_string(),
                preview: Some("x < y & z".to_string()),
                note: None,
                bash_path: None,
            },
            storage_path: String::new(),
        }];

        let manifest = render_attachment_manifest(&entries);
        assert!(
            manifest.contains("a&amp;b&quot;&lt;c&gt;.pdf"),
            "{manifest}"
        );
        assert!(manifest.contains("/tmp/a&amp;b&quot;.txt"), "{manifest}");
        assert!(manifest.contains("x &lt; y &amp; z"), "{manifest}");
        assert!(manifest.contains("size=\"10\""), "{manifest}");
    }

    #[test]
    fn empty_manifest_is_empty() {
        assert!(render_attachment_manifest(&[]).is_empty());
    }

    #[test]
    fn projection_inlines_small_and_manifests_large_with_reference() {
        let resolver = crate::storage::attachment_reference;
        let files = vec![
            file_data("small.txt", 400),
            file_data("large.txt", ap::INLINE_TOKENS * 4 + 4),
        ];
        let stored_files = vec![
            Some(StoredFile {
                storage_path: "files/small.txt".to_string(),
            }),
            Some(StoredFile {
                storage_path: "files/large.txt".to_string(),
            }),
        ];

        let (inline, manifest) = project_file_attachments(&resolver, &files, &stored_files, true);

        assert_eq!(inline.len(), 1);
        assert_eq!(inline[0].name, "small.txt");
        assert_eq!(manifest.len(), 1);
        assert_eq!(manifest[0].name, "large.txt");
        assert_eq!(manifest[0].path, "attachment://large.txt");
        assert!(
            manifest[0]
                .preview
                .as_deref()
                .is_some_and(|preview| !preview.is_empty())
        );
    }
}
