use anyhow::Result;
use chrono::Utc;
use sqlx::Row;
use uuid::Uuid;

use super::Database;
use crate::models::{
    ConversationSearchResult, CreateMessageRequest, Message, MessageSearchResult, ReplySender,
    SiblingGroup,
};
use crate::search;
use crate::tokenizer;

/// Depth bound for tree walks. Real conversations stay far below this; the
/// bound only stops a `parent_id` cycle (possible only through pathological
/// merges — the tree columns carry no FK) from expanding a recursive CTE or
/// descent loop forever.
const MAX_TREE_DEPTH: i64 = 100_000;

impl Database {
    pub async fn create_message(&self, req: CreateMessageRequest) -> Result<Message> {
        self.create_message_with_id(Uuid::now_v7().to_string(), req)
            .await
    }

    /// `create_message` with a caller-chosen id. The composer picks the id
    /// of a user message so it can show the message before the insert lands.
    pub async fn create_message_with_id(
        &self,
        id: String,
        req: CreateMessageRequest,
    ) -> Result<Message> {
        tracing::info!("🔒 [db] Creating message...");
        let now = Utc::now().to_rfc3339();

        let target_id = req.conversation_id.as_deref().unwrap_or("unknown");
        tracing::info!(
            "💾 [db] Executing INSERT for message (conversation_id: {})",
            target_id
        );

        // Tree placement:
        // - `parent_id: Some(id)`  -> child of that (live, same-conversation) message
        // - `parent_id: Some("")`  -> root level: sibling of a first-turn message
        // - `parent_id: None`      -> append under the conversation's active leaf
        let parent_id = match req.parent_id.as_deref() {
            Some(explicit) if explicit.is_empty() => None,
            Some(explicit) => {
                let live: Option<(Option<String>,)> = sqlx::query_as(
                    "SELECT conversation_id FROM messages 
                     WHERE id = ? AND deleted_at IS NULL",
                )
                .bind(explicit)
                .fetch_optional(self.pool.as_ref())
                .await?;
                match live {
                    Some((parent_conversation,))
                        if parent_conversation.as_deref() == req.conversation_id.as_deref() =>
                    {
                        Some(explicit.to_string())
                    }
                    _ => anyhow::bail!(
                        "Parent message {explicit} is not a live message of conversation {target_id}"
                    ),
                }
            }
            None => match req.conversation_id.as_deref() {
                Some(conv) => self.resolve_active_leaf(conv).await,
                None => None,
            },
        };

        sqlx::query(
            "INSERT INTO messages (id, conversation_id, parent_id, sender_type, sender_id, content, tokens, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(&req.conversation_id)
        .bind(&parent_id)
        .bind(&req.sender_type)
        .bind(&req.sender_id)
        .bind(&req.content)
        .bind(req.tokens)
        .bind(&now)
        .bind(&now)
        .execute(self.pool.as_ref())
        .await?;

        let tokenized = tokenizer::tokenize_for_search(&req.content);
        let conv_id = req.conversation_id.as_deref().unwrap_or("");
        sqlx::query(
            "INSERT INTO messages_fts(content, message_id, conversation_id) VALUES (?, ?, ?)",
        )
        .bind(&tokenized)
        .bind(&id)
        .bind(conv_id)
        .execute(self.pool.as_ref())
        .await?;

        if !conv_id.is_empty() {
            // The new message is the growing tip of its branch: appends and
            // sibling variants both become the active leaf.
            sqlx::query(
                "UPDATE conversations SET updated_at = ?, active_message_id = ? WHERE id = ?",
            )
            .bind(&now)
            .bind(&id)
            .bind(conv_id)
            .execute(self.pool.as_ref())
            .await?;
        }

        tracing::info!("✅ [db] INSERT completed");

        tracing::info!("🔍 [db] Retrieving created message...");
        let result = self
            .get_message(&id)
            .await?
            .ok_or_else(|| anyhow::anyhow!("Failed to retrieve created message"));
        tracing::info!("✅ [db] Message retrieved: {:?}", result.is_ok());
        result
    }

    pub async fn get_message(&self, id: &str) -> Result<Option<Message>> {
        let row = sqlx::query(
            "SELECT id, conversation_id, parent_id, sender_type, sender_id, content, tokens, created_at
             FROM messages WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(id)
        .fetch_optional(self.pool.as_ref())
        .await?;

        match row {
            Some(row) => Ok(Some(Message {
                id: row.get("id"),
                conversation_id: row.get("conversation_id"),
                parent_id: row.get("parent_id"),
                sender_type: row.get("sender_type"),
                sender_id: row.get("sender_id"),
                content: row.get("content"),
                tokens: row.get("tokens"),
                created_at: row.get("created_at"),
            })),
            None => Ok(None),
        }
    }

    /// List the ACTIVE PATH of a conversation, oldest first: the ancestor
    /// chain of the active leaf (see [`Database::resolve_active_leaf`]).
    /// Off-branch siblings stay invisible here — they surface only through
    /// [`Database::get_sibling_groups`].
    ///
    /// `limit` caps the result to the newest `limit` path members (chat
    /// view tail window). `before` = `(created_at, id)` cursor returns only
    /// members strictly older than that tuple (upward pagination); it
    /// requires `limit`. `None, None` keeps the full-path behavior.
    pub async fn list_messages_by_conversation(
        &self,
        conversation_id: &str,
        limit: Option<i64>,
        before: Option<(&str, &str)>,
    ) -> Result<Vec<Message>> {
        if before.is_some() && limit.is_none() {
            anyhow::bail!("list_messages_by_conversation: `before` requires `limit`");
        }

        let Some(leaf) = self.resolve_active_leaf(conversation_id).await else {
            return Ok(Vec::new());
        };

        // Walk leaf -> root following parent links. The recursion only
        // extends through LIVE parents, so a tombstoned (or missing) link
        // ends the path read-time — an orphaned tail degrades gracefully
        // instead of erroring. The depth cap bounds hypothetical cycles
        // introduced by pathological merges.
        let rows = sqlx::query(&format!(
            "WITH RECURSIVE chain(id, depth) AS (
                 SELECT id, 0 FROM messages WHERE id = ?1
                 UNION ALL
                 SELECT m.id, chain.depth + 1
                 FROM messages m
                 JOIN chain ON m.id = (SELECT parent_id FROM messages WHERE id = chain.id)
                 WHERE m.deleted_at IS NULL AND chain.depth < {MAX_TREE_DEPTH}
             )
             SELECT msg.id, msg.conversation_id, msg.parent_id, msg.sender_type,
                    msg.sender_id, msg.content, msg.tokens, msg.created_at
             FROM messages msg JOIN chain ON msg.id = chain.id
             ORDER BY chain.depth DESC, msg.created_at ASC, msg.id ASC",
        ))
        .bind(&leaf)
        .fetch_all(self.pool.as_ref())
        .await?;

        let mut path: Vec<Message> = rows
            .iter()
            .map(|row| Message {
                id: row.get("id"),
                conversation_id: row.get("conversation_id"),
                parent_id: row.get("parent_id"),
                sender_type: row.get("sender_type"),
                sender_id: row.get("sender_id"),
                content: row.get("content"),
                tokens: row.get("tokens"),
                created_at: row.get("created_at"),
            })
            .collect();

        if let Some((before_created_at, before_id)) = before {
            let before_created_at = before_created_at.to_string();
            let before_id = before_id.to_string();
            path.retain(|m| (&m.created_at, &m.id) < (&before_created_at, &before_id));
        }
        if let Some(limit) = limit {
            let limit = limit.max(0) as usize;
            if path.len() > limit {
                path.drain(..path.len() - limit);
            }
        }

        Ok(path)
    }

    /// Resolve the conversation's active leaf. Falls back to the newest live
    /// message (legacy `(created_at, id)` tip) when the stored pointer is
    /// missing or points at a dead row, self-healing the stored pointer so
    /// the repair propagates through snapshot sync.
    pub async fn resolve_active_leaf(&self, conversation_id: &str) -> Option<String> {
        let stored: Option<(Option<String>,)> = sqlx::query_as(
            "SELECT active_message_id FROM conversations WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(conversation_id)
        .fetch_optional(self.pool.as_ref())
        .await
        .ok()
        .flatten();

        if let Some((Some(active),)) = &stored
            && sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM messages 
                 WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL",
            )
            .bind(active)
            .bind(conversation_id)
            .fetch_one(self.pool.as_ref())
            .await
            .is_ok_and(|n| n > 0)
        {
            return Some(active.clone());
        }

        // Fallback + self-heal: newest live message by the legacy ordering.
        let fallback: Option<(String,)> = sqlx::query_as(
            "SELECT id FROM messages 
             WHERE conversation_id = ? AND deleted_at IS NULL 
             ORDER BY created_at DESC, id DESC LIMIT 1",
        )
        .bind(conversation_id)
        .fetch_optional(self.pool.as_ref())
        .await
        .ok()
        .flatten();

        if let Some((id,)) = &fallback {
            let now = Utc::now().to_rfc3339();
            let _ = sqlx::query(
                "UPDATE conversations SET active_message_id = ?, updated_at = ? 
                 WHERE id = ? AND deleted_at IS NULL",
            )
            .bind(id)
            .bind(&now)
            .bind(conversation_id)
            .execute(self.pool.as_ref())
            .await;
        }
        fallback.map(|(id,)| id)
    }

    pub async fn delete_messages_in_conversation(&self, conversation_id: &str) -> Result<()> {
        sqlx::query("DELETE FROM messages_fts WHERE conversation_id = ?")
            .bind(conversation_id)
            .execute(self.pool.as_ref())
            .await?;
        // Children first (while the parent rows still read as live), then
        // the messages themselves.
        crate::db::soft_delete::tombstone_children_of_messages(
            self.pool.as_ref(),
            "conversation_id = ?",
            &[conversation_id],
        )
        .await?;
        // Soft-delete (ADR 01): truncated messages tombstone instead of hard
        // DELETE so the deletion propagates through snapshot merges.
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query(&crate::db::soft_delete::tombstone_update(
            "messages",
            "conversation_id = ?2 AND deleted_at IS NULL",
        ))
        .bind(&now)
        .bind(conversation_id)
        .execute(self.pool.as_ref())
        .await?;
        // No live message remains: clear the tree pointer with the same LWW
        // row update so peers converge on the empty conversation too.
        sqlx::query(
            "UPDATE conversations SET active_message_id = NULL, updated_at = ? 
             WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(&now)
        .bind(conversation_id)
        .execute(self.pool.as_ref())
        .await?;
        Ok(())
    }

    /// Tombstone `message_id` and its whole SUBTREE (descendants on every
    /// branch), then repoint the active leaf at the nearest live ancestor.
    /// Tree replacement for the legacy created_at-tail truncation.
    pub async fn delete_messages_from(
        &self,
        conversation_id: &str,
        message_id: &str,
    ) -> Result<()> {
        let target = self.get_message(message_id).await?;
        let target = target.ok_or_else(|| anyhow::anyhow!("Message not found: {}", message_id))?;
        if target.conversation_id.as_deref() != Some(conversation_id) {
            anyhow::bail!("Message {message_id} does not belong to conversation {conversation_id}");
        }

        // Every descendant on every branch (their own deleted state is
        // irrelevant — live grandchildren under dead children must die too).
        // The CTE rides a FROM subquery (SQLite allows WITH there, unlike
        // directly inside IN(...)). UNION (not ALL) projects id only, so a
        // parent cycle — creatable solely by pathological merges, the tree
        // columns carry no FK — starves the frontier of unseen ids and
        // terminates at table size instead of expanding forever.
        // Anchors are numbered explicitly: tombstone_update's wipe reserves
        // ?1 for the timestamps, so any predicate consumed by it must anchor
        // the subtree at ?2 — sqlx binds positionally and a bare `?` after
        // `?1` misnumbers.
        let subtree_anchor = "\
            WITH RECURSIVE sub(id) AS (
                SELECT id FROM messages WHERE id = ?
                UNION
                SELECT m.id FROM messages m JOIN sub ON m.parent_id = sub.id
            )
            SELECT id FROM sub";
        // Single-parameter users (FTS delete, EXISTS probe) bind the anchor
        // at ?1; tombstone_update users bind it at ?2 (after the wipe's ?1).
        let subtree_ids_1 = format!("SELECT id FROM ( {subtree_anchor} )");
        let subtree_ids_2 = format!(
            "SELECT id FROM ( {} )",
            subtree_anchor.replacen("= ?", "= ?2", 1)
        );

        sqlx::query(&format!(
            "DELETE FROM messages_fts WHERE message_id IN ({subtree_ids_1})"
        ))
        .bind(message_id)
        .execute(self.pool.as_ref())
        .await?;
        // Children first (while the parent rows still read as live), then
        // the messages themselves.
        crate::db::soft_delete::tombstone_children_of_messages(
            self.pool.as_ref(),
            &format!("id IN ({subtree_ids_2})"),
            &[message_id],
        )
        .await?;
        // Soft-delete (ADR 01): regenerated tail messages tombstone instead
        // of hard DELETE so the truncation propagates through merges.
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query(&crate::db::soft_delete::tombstone_update(
            "messages",
            &format!("id IN ({subtree_ids_2}) AND deleted_at IS NULL"),
        ))
        .bind(&now)
        .bind(message_id)
        .execute(self.pool.as_ref())
        .await?;

        // Active leaf fallback: if the pointer died with the subtree, land
        // on the nearest live ancestor (the pre-existing branch tip).
        let active: Option<(Option<String>,)> = sqlx::query_as(
            "SELECT active_message_id FROM conversations WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(conversation_id)
        .fetch_optional(self.pool.as_ref())
        .await?;
        if let Some((Some(active_id),)) = active {
            let in_subtree: bool = sqlx::query_scalar(&format!(
                "SELECT EXISTS(SELECT 1 FROM ({subtree_ids_1}) WHERE id = ?)"
            ))
            .bind(message_id)
            .bind(&active_id)
            .fetch_one(self.pool.as_ref())
            .await
            .unwrap_or(false);
            if in_subtree {
                let fallback = self.nearest_live_ancestor(&target.parent_id).await;
                sqlx::query(
                    "UPDATE conversations SET active_message_id = ?, updated_at = ? 
                     WHERE id = ? AND deleted_at IS NULL",
                )
                .bind(&fallback)
                .bind(&now)
                .bind(conversation_id)
                .execute(self.pool.as_ref())
                .await?;
            }
        }
        Ok(())
    }

    /// First live ancestor of `start` (or NULL at the root). The path walk
    /// in [`Database::list_messages_by_conversation`] tolerates dead links,
    /// so a NULL result simply empties the conversation view.
    async fn nearest_live_ancestor(&self, start: &Option<String>) -> Option<String> {
        let mut current = start.clone();
        let mut visited = std::collections::HashSet::new();
        while let Some(id) = current.clone()
            && visited.insert(id.clone())
        {
            let live: Option<(i64,)> =
                sqlx::query_as("SELECT 1 FROM messages WHERE id = ? AND deleted_at IS NULL")
                    .bind(&id)
                    .fetch_optional(self.pool.as_ref())
                    .await
                    .ok()
                    .flatten();
            if live.is_some() {
                return Some(id);
            }
            // Dead link: hop over it via the raw parent lookup so the chain
            // survives intermediate loss. The visited set stops a parent
            // cycle (pathological merges — see MAX_TREE_DEPTH) from
            // spinning forever.
            let raw: Option<(Option<String>,)> =
                sqlx::query_as("SELECT parent_id FROM messages WHERE id = ?")
                    .bind(&id)
                    .fetch_optional(self.pool.as_ref())
                    .await
                    .ok()
                    .flatten();
            current = raw.and_then(|(parent,)| parent);
        }
        None
    }

    /// Point the active leaf DIRECTLY at `message_id` (no newest-descendant
    /// descent). Used by regenerate: the leaf must sit on the user message
    /// so the regenerated assistant lands as its sibling, not its child.
    pub async fn rewind_active_to(&self, conversation_id: &str, message_id: &str) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        sqlx::query(
            "UPDATE conversations SET active_message_id = ?, updated_at = ? 
             WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(message_id)
        .bind(&now)
        .bind(conversation_id)
        .execute(self.pool.as_ref())
        .await?;
        Ok(())
    }

    /// Switch the conversation's active branch. Lands on the NEWEST LEAF of
    /// the branch containing `message_id` (the active node is
    /// always a leaf), so switching to an old variant shows
    /// its full continuation.
    pub async fn set_active_message(
        &self,
        conversation_id: &str,
        message_id: &str,
    ) -> Result<Message> {
        let target = self.get_message(message_id).await?;
        let target = target.ok_or_else(|| anyhow::anyhow!("Message not found: {}", message_id))?;
        if target.conversation_id.as_deref() != Some(conversation_id) {
            anyhow::bail!("Message {message_id} does not belong to conversation {conversation_id}");
        }

        // Descend the newest-child chain to the branch tip. The visited
        // set stops a parent cycle (possible only through pathological
        // merges — see MAX_TREE_DEPTH) from spinning forever.
        let mut leaf = target.id.clone();
        let mut visited = std::collections::HashSet::from([leaf.clone()]);
        loop {
            let next: Option<(String,)> = sqlx::query_as(
                "SELECT id FROM messages
                 WHERE parent_id = ? AND deleted_at IS NULL
                 ORDER BY created_at DESC, id DESC LIMIT 1",
            )
            .bind(&leaf)
            .fetch_optional(self.pool.as_ref())
            .await?;
            match next {
                Some((id,)) if visited.insert(id.clone()) => leaf = id,
                _ => break,
            }
        }

        let now = Utc::now().to_rfc3339();
        sqlx::query(
            "UPDATE conversations SET active_message_id = ?, updated_at = ? 
             WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(&leaf)
        .bind(&now)
        .bind(conversation_id)
        .execute(self.pool.as_ref())
        .await?;

        self.get_message(&leaf)
            .await?
            .ok_or_else(|| anyhow::anyhow!("Active leaf vanished: {leaf}"))
    }

    /// Sibling variants per parent for the branch navigator: every live
    /// message of the conversation grouped by `parent_id` (NULL = first
    /// turn), ordered `(created_at, id)`, keeping only groups with more
    /// than one member.
    /// Models and assistants that wrote AI replies, newest reply first, one
    /// entry per sender. Replies in deleted conversations and in leftover
    /// translation scratch conversations do not count.
    pub async fn recent_reply_senders(&self, limit: i64) -> Result<Vec<ReplySender>> {
        let rows = sqlx::query(
            "SELECT m.sender_type, m.sender_id, MAX(m.created_at) AS last_reply_at \
             FROM messages m \
             JOIN conversations c ON c.id = m.conversation_id \
             WHERE m.deleted_at IS NULL AND c.deleted_at IS NULL AND c.title <> ? \
               AND m.sender_type IN ('model', 'assistant') \
               AND m.sender_id IS NOT NULL \
             GROUP BY m.sender_type, m.sender_id \
             ORDER BY last_reply_at DESC \
             LIMIT ?",
        )
        .bind(super::conversations::TRANSLATION_SCRATCH_TITLE)
        .bind(limit)
        .fetch_all(self.pool())
        .await?;
        rows.iter()
            .map(|row| {
                Ok(ReplySender {
                    sender_type: row.try_get("sender_type")?,
                    sender_id: row.try_get("sender_id")?,
                    last_reply_at: row.try_get("last_reply_at")?,
                })
            })
            .collect()
    }

    pub async fn get_sibling_groups(&self, conversation_id: &str) -> Result<Vec<SiblingGroup>> {
        let rows: Vec<(Option<String>, String)> = sqlx::query_as(
            "SELECT parent_id, id FROM messages 
             WHERE conversation_id = ? AND deleted_at IS NULL 
             ORDER BY created_at ASC, id ASC",
        )
        .bind(conversation_id)
        .fetch_all(self.pool.as_ref())
        .await?;

        // Group by parent across the whole conversation (siblings are not
        // necessarily adjacent in time). '' keys the first-turn group
        // (NULL parent); message ids are UUIDs, never ''.
        let mut by_parent: std::collections::BTreeMap<String, Vec<String>> =
            std::collections::BTreeMap::new();
        for (parent_id, id) in rows {
            by_parent
                .entry(parent_id.unwrap_or_default())
                .or_default()
                .push(id);
        }
        Ok(by_parent
            .into_iter()
            .filter(|(_, ids)| ids.len() > 1)
            .map(|(parent, message_ids)| SiblingGroup {
                parent_id: if parent.is_empty() {
                    None
                } else {
                    Some(parent)
                },
                message_ids,
            })
            .collect())
    }

    /// Backfill messages_fts with existing messages (idempotent; runs once per DB).
    pub async fn backfill_fts(&self) -> Result<()> {
        const FTS_BACKFILLED_KEY: &str = "fts_backfilled";
        if self.get_setting(FTS_BACKFILLED_KEY).await?.as_deref() == Some("1") {
            return Ok(());
        }

        #[derive(sqlx::FromRow)]
        struct MessageRow {
            id: String,
            conversation_id: Option<String>,
            content: String,
        }

        let rows = sqlx::query_as::<_, MessageRow>(
            "SELECT id, conversation_id, content FROM messages WHERE deleted_at IS NULL",
        )
        .fetch_all(self.pool.as_ref())
        .await?;

        sqlx::query("DELETE FROM messages_fts")
            .execute(self.pool.as_ref())
            .await?;

        for row in &rows {
            let tokenized = tokenizer::tokenize_for_search(&row.content);
            let conv_id = row.conversation_id.as_deref().unwrap_or("");
            sqlx::query(
                "INSERT OR IGNORE INTO messages_fts(content, message_id, conversation_id) VALUES (?, ?, ?)",
            )
            .bind(&tokenized)
            .bind(&row.id)
            .bind(conv_id)
            .execute(self.pool.as_ref())
            .await?;
        }

        self.set_setting(FTS_BACKFILLED_KEY, "1").await?;
        tracing::info!("FTS backfill completed for {} messages", rows.len());
        Ok(())
    }

    /// Reconcile `messages_fts` with `messages` after a snapshot merge.
    ///
    /// Merged rows arrive through the engine's ATTACH/INSERT path and bypass
    /// `create_message`'s FTS maintenance, so the index drifts: new rows are
    /// unindexed, merge-applied tombstones leave stale entries (local
    /// tombstones delete eagerly), and a crash mid-pass leaves the index
    /// partial. `backfill_fts` cannot help here — its `fts_backfilled` guard
    /// turns it into a one-time full rebuild at startup.
    ///
    /// Pure set reconciliation — no clocks, no stored state (the `settings`
    /// table is itself synced, so a watermark there would leak across
    /// devices): drop entries whose message is tombstoned or gone, then index
    /// live messages missing from the index. Convergent and idempotent.
    ///
    /// Invariant relied on: message `content` is append-only (no code path
    /// UPDATEs it; edits are modeled as new rows). If an in-place edit is
    /// ever added, it must reindex that message's FTS row itself — an
    /// indexed-but-changed row is invisible to this pass.
    pub async fn sync_fts_incremental(&self) -> Result<()> {
        #[derive(sqlx::FromRow)]
        struct MessageRow {
            id: String,
            conversation_id: Option<String>,
            content: String,
        }

        let mut tx = self.pool.begin().await?;

        sqlx::query(
            "DELETE FROM messages_fts \
             WHERE message_id IN (SELECT id FROM messages WHERE deleted_at IS NOT NULL) \
                OR message_id NOT IN (SELECT id FROM messages)",
        )
        .execute(&mut *tx)
        .await?;

        let rows = sqlx::query_as::<_, MessageRow>(
            "SELECT id, conversation_id, content FROM messages \
             WHERE deleted_at IS NULL \
               AND id NOT IN (SELECT message_id FROM messages_fts)",
        )
        .fetch_all(&mut *tx)
        .await?;

        for row in &rows {
            let tokenized = tokenizer::tokenize_for_search(&row.content);
            sqlx::query(
                "INSERT INTO messages_fts(content, message_id, conversation_id) VALUES (?, ?, ?)",
            )
            .bind(&tokenized)
            .bind(&row.id)
            .bind(row.conversation_id.as_deref().unwrap_or(""))
            .execute(&mut *tx)
            .await?;
        }

        tx.commit().await?;

        if !rows.is_empty() {
            tracing::info!("FTS incremental sync indexed {} messages", rows.len());
        }
        Ok(())
    }

    pub async fn search_messages(
        &self,
        query: &str,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<MessageSearchResult>> {
        let tokenized_query = tokenizer::tokenize_query(query);
        if tokenized_query.trim().is_empty() {
            return Ok(Vec::new());
        }

        #[derive(sqlx::FromRow)]
        struct Row {
            message_id: String,
            conversation_id: Option<String>,
            conversation_title: Option<String>,
            sender_type: String,
            content: String,
            created_at: String,
        }

        let rows = sqlx::query_as::<_, Row>(
            "SELECT m.id as message_id, m.conversation_id, c.title as conversation_title,
                    m.sender_type, m.content, m.created_at
             FROM messages_fts fts
             JOIN messages m ON m.id = fts.message_id
             LEFT JOIN conversations c ON c.id = m.conversation_id
             WHERE messages_fts MATCH ? AND m.deleted_at IS NULL
               AND (c.id IS NULL OR c.deleted_at IS NULL)
             ORDER BY fts.rank
             LIMIT ? OFFSET ?",
        )
        .bind(&tokenized_query)
        .bind(limit)
        .bind(offset)
        .fetch_all(self.pool.as_ref())
        .await?;

        let query_terms: Vec<String> = tokenized_query
            .split_whitespace()
            .map(String::from)
            .collect();

        let results = rows
            .into_iter()
            .map(|r| {
                let content_snippet =
                    search::snippet::build_snippet(&r.content, &query_terms, 6, 1, 120);
                MessageSearchResult {
                    message_id: r.message_id,
                    conversation_id: r.conversation_id.unwrap_or_default(),
                    conversation_title: r.conversation_title,
                    sender_type: r.sender_type,
                    content_snippet,
                    created_at: r.created_at,
                }
            })
            .collect();

        Ok(results)
    }

    pub async fn search_conversations(
        &self,
        query: &str,
        limit: i64,
    ) -> Result<Vec<ConversationSearchResult>> {
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let pattern = format!("%{}%", query);

        #[derive(sqlx::FromRow)]
        struct Row {
            id: String,
            title: String,
            updated_at: String,
            last_message: Option<String>,
        }

        let rows = sqlx::query_as::<_, Row>(
            "SELECT c.id, c.title, c.updated_at,
                    (SELECT m.content FROM messages m WHERE m.conversation_id = c.id AND m.deleted_at IS NULL ORDER BY m.created_at DESC LIMIT 1) as last_message
             FROM conversations c
             WHERE c.title LIKE ? AND c.deleted_at IS NULL
             ORDER BY c.updated_at DESC
             LIMIT ?",
        )
        .bind(&pattern)
        .bind(limit)
        .fetch_all(self.pool.as_ref())
        .await?;

        let results = rows
            .into_iter()
            .map(|r| ConversationSearchResult {
                id: r.id,
                title: r.title,
                updated_at: r.updated_at,
                last_message: r.last_message,
            })
            .collect();

        Ok(results)
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    async fn test_db() -> (Database, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::new(dir.path().join("t.db").to_str().unwrap())
            .await
            .unwrap();
        (db, dir)
    }

    /// Insert a message row the way a snapshot merge does: direct SQL that
    /// bypasses `create_message`'s FTS maintenance.
    async fn merged_message(db: &Database, id: &str, content: &str, ts: &str) {
        sqlx::query(
            "INSERT INTO messages (id, sender_type, content, created_at, updated_at) \
             VALUES (?, 'user', ?, ?, ?)",
        )
        .bind(id)
        .bind(content)
        .bind(ts)
        .bind(ts)
        .execute(db.pool())
        .await
        .unwrap();
    }

    async fn fts_entry_count(db: &Database, message_id: &str) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM messages_fts WHERE message_id = ?")
            .bind(message_id)
            .fetch_one(db.pool())
            .await
            .unwrap()
    }

    async fn search_hits(db: &Database, query: &str) -> Vec<String> {
        db.search_messages(query, 50, 0)
            .await
            .unwrap()
            .into_iter()
            .map(|r| r.message_id)
            .collect()
    }

    #[tokio::test]
    async fn merged_rows_become_searchable() {
        let (db, _dir) = test_db().await;
        merged_message(&db, "m1", "zebra crossing ahead", "2026-01-01T00:00:00Z").await;
        merged_message(&db, "m2", "quixotic tangram", "2026-01-02T00:00:00Z").await;

        assert!(
            search_hits(&db, "zebra").await.is_empty(),
            "sanity: not indexed yet"
        );

        db.sync_fts_incremental().await.unwrap();

        assert_eq!(search_hits(&db, "zebra").await, vec!["m1"]);
        assert_eq!(search_hits(&db, "quixotic").await, vec!["m2"]);
    }

    #[tokio::test]
    async fn second_run_is_noop() {
        let (db, _dir) = test_db().await;
        merged_message(&db, "m1", "stable content", "2026-01-01T00:00:00Z").await;
        db.sync_fts_incremental().await.unwrap();

        let before: Vec<(String, String)> =
            sqlx::query_as("SELECT message_id, content FROM messages_fts ORDER BY message_id")
                .fetch_all(db.pool())
                .await
                .unwrap();

        db.sync_fts_incremental().await.unwrap();

        let after: Vec<(String, String)> =
            sqlx::query_as("SELECT message_id, content FROM messages_fts ORDER BY message_id")
                .fetch_all(db.pool())
                .await
                .unwrap();
        assert_eq!(before, after);
    }

    #[tokio::test]
    async fn tombstone_arriving_via_merge_drops_entry() {
        let (db, _dir) = test_db().await;
        merged_message(&db, "m1", "ephemeral note", "2026-01-01T00:00:00Z").await;
        db.sync_fts_incremental().await.unwrap();
        assert_eq!(fts_entry_count(&db, "m1").await, 1);

        // Merge-applied tombstone: raw UPDATE, bypassing the local eager
        // FTS delete that delete_messages_in_conversation performs.
        sqlx::query("UPDATE messages SET deleted_at = '2026-01-02T00:00:00Z' WHERE id = 'm1'")
            .execute(db.pool())
            .await
            .unwrap();

        db.sync_fts_incremental().await.unwrap();

        assert_eq!(fts_entry_count(&db, "m1").await, 0);
        assert!(search_hits(&db, "ephemeral").await.is_empty());
    }

    #[tokio::test]
    async fn orphaned_entries_removed() {
        let (db, _dir) = test_db().await;
        merged_message(&db, "m1", "vanishing ink", "2026-01-01T00:00:00Z").await;
        db.sync_fts_incremental().await.unwrap();

        sqlx::query("DELETE FROM messages WHERE id = 'm1'")
            .execute(db.pool())
            .await
            .unwrap();

        db.sync_fts_incremental().await.unwrap();

        assert_eq!(fts_entry_count(&db, "m1").await, 0);
    }

    #[tokio::test]
    async fn missing_entries_selfheal() {
        let (db, _dir) = test_db().await;
        merged_message(&db, "m1", "resilient text", "2026-01-01T00:00:00Z").await;
        db.sync_fts_incremental().await.unwrap();

        // Simulate drift: index entry lost (crash between insert and commit,
        // or a resurrected row after eager tombstone delete).
        sqlx::query("DELETE FROM messages_fts WHERE message_id = 'm1'")
            .execute(db.pool())
            .await
            .unwrap();

        db.sync_fts_incremental().await.unwrap();

        assert_eq!(search_hits(&db, "resilient").await, vec!["m1"]);
    }

    #[tokio::test]
    async fn create_message_path_not_duplicated() {
        let (db, _dir) = test_db().await;
        db.create_message(CreateMessageRequest {
            conversation_id: None,
            parent_id: None,
            sender_type: "user".into(),
            sender_id: None,
            content: "ordinary path".into(),
            tokens: Some(3),
        })
        .await
        .unwrap();

        db.sync_fts_incremental().await.unwrap();

        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM messages_fts")
            .fetch_one(db.pool())
            .await
            .unwrap();
        assert_eq!(count, 1, "exactly one entry per live message");
    }

    #[tokio::test]
    async fn window_pagination_covers_full_history_exactly_once() {
        let (db, _dir) = test_db().await;
        let conv = db
            .create_conversation(crate::models::CreateConversationRequest {
                id: None,
                title: "t".into(),
            })
            .await
            .unwrap();
        let conv_id = conv.id.as_str();
        // Five messages in one conversation; m3 shares m2's timestamp to
        // force the (created_at, id) tiebreak. Rows are chained into a
        // path (tree order = legacy order) with the last row active.
        let mut prev_id: Option<String> = None;
        for (id, ts) in [
            ("m1", "2026-01-01T00:00:01Z"),
            ("m2", "2026-01-01T00:00:02Z"),
            ("m3", "2026-01-01T00:00:02Z"),
            ("m4", "2026-01-01T00:00:03Z"),
            ("m5", "2026-01-01T00:00:04Z"),
        ] {
            sqlx::query(
                "INSERT INTO messages (id, conversation_id, parent_id, sender_type, content, created_at, updated_at) \
                 VALUES (?, ?, ?, 'user', ?, ?, ?)",
            )
            .bind(id)
            .bind(conv_id)
            .bind(&prev_id)
            .bind(id)
            .bind(ts)
            .bind(ts)
            .execute(db.pool())
            .await
            .unwrap();
            prev_id = Some(id.to_string());
        }
        sqlx::query("UPDATE conversations SET active_message_id = ? WHERE id = ?")
            .bind(&prev_id)
            .bind(conv_id)
            .execute(db.pool())
            .await
            .unwrap();

        fn ids(msgs: &[Message]) -> Vec<&str> {
            msgs.iter().map(|m| m.id.as_str()).collect()
        }

        // Full history (legacy path) with deterministic tie order.
        let all = db
            .list_messages_by_conversation(conv_id, None, None)
            .await
            .unwrap();
        assert_eq!(ids(&all), ["m1", "m2", "m3", "m4", "m5"]);

        // Tail window of 3 = newest three, oldest-first.
        let tail = db
            .list_messages_by_conversation(conv_id, Some(3), None)
            .await
            .unwrap();
        assert_eq!(ids(&tail), ["m3", "m4", "m5"]);

        // Upward page before the oldest loaded message covers the remainder.
        let older = db
            .list_messages_by_conversation(conv_id, Some(3), Some(("2026-01-01T00:00:02Z", "m3")))
            .await
            .unwrap();
        assert_eq!(ids(&older), ["m1", "m2"]);

        // Walking pages reconstruct the full history exactly once.
        assert_eq!(
            [older, tail]
                .concat()
                .iter()
                .map(|m| m.id.clone())
                .collect::<Vec<_>>(),
            all.iter().map(|m| m.id.clone()).collect::<Vec<_>>()
        );

        // `before` requires `limit`.
        assert!(
            db.list_messages_by_conversation(conv_id, None, Some(("2026-01-01T00:00:02Z", "m3")))
                .await
                .is_err()
        );
    }

    async fn conv(db: &Database) -> String {
        db.create_conversation(crate::models::CreateConversationRequest {
            id: None,
            title: "t".into(),
        })
        .await
        .unwrap()
        .id
    }

    async fn send(db: &Database, conv_id: &str, content: &str) -> Message {
        db.create_message(CreateMessageRequest {
            conversation_id: Some(conv_id.to_string()),
            parent_id: None,
            sender_type: "user".to_string(),
            sender_id: None,
            content: content.to_string(),
            tokens: None,
        })
        .await
        .unwrap()
    }

    async fn reply(db: &Database, conv_id: &str, parent: &Message, content: &str) -> Message {
        db.create_message(CreateMessageRequest {
            conversation_id: Some(conv_id.to_string()),
            parent_id: Some(parent.id.clone()),
            sender_type: "assistant".to_string(),
            sender_id: None,
            content: content.to_string(),
            tokens: None,
        })
        .await
        .unwrap()
    }

    async fn path_contents(db: &Database, conv_id: &str) -> Vec<String> {
        db.list_messages_by_conversation(conv_id, None, None)
            .await
            .unwrap()
            .into_iter()
            .map(|m| m.content)
            .collect()
    }

    #[tokio::test]
    async fn appends_chain_under_active_leaf() {
        let (db, _dir) = test_db().await;
        let conv_id = conv(&db).await;

        let u1 = send(&db, &conv_id, "q1").await;
        let a1 = reply(&db, &conv_id, &u1, "a1").await;

        assert_eq!(a1.parent_id.as_deref(), Some(u1.id.as_str()));
        assert_eq!(path_contents(&db, &conv_id).await, ["q1", "a1"]);
    }

    #[tokio::test]
    async fn resend_creates_sibling_and_keeps_old_branch() {
        let (db, _dir) = test_db().await;
        let conv_id = conv(&db).await;

        let u1 = send(&db, &conv_id, "q1").await;
        let _a1 = reply(&db, &conv_id, &u1, "old answer").await;

        // Resend: a sibling user message under the SAME parent (u1's parent
        // is the tree root, expressed via the root sentinel "").
        let u2 = db
            .create_message(CreateMessageRequest {
                conversation_id: Some(conv_id.to_string()),
                parent_id: u1.parent_id.clone().or_else(|| Some(String::new())),
                sender_type: "user".to_string(),
                sender_id: None,
                content: "q1 (resent)".to_string(),
                tokens: None,
            })
            .await
            .unwrap();
        assert_eq!(u2.parent_id, u1.parent_id);
        let _a2 = reply(&db, &conv_id, &u2, "new answer").await;

        // Active path shows only the new branch; the old one survives.
        assert_eq!(
            path_contents(&db, &conv_id).await,
            ["q1 (resent)", "new answer"]
        );

        let groups = db.get_sibling_groups(&conv_id).await.unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].parent_id, None);
        assert_eq!(groups[0].message_ids, [u1.id.clone(), u2.id]);

        // Switching back to the old user message restores its branch.
        db.set_active_message(&conv_id, &u1.id).await.unwrap();
        assert_eq!(path_contents(&db, &conv_id).await, ["q1", "old answer"]);
    }

    #[tokio::test]
    async fn regenerate_lands_as_assistant_sibling() {
        let (db, _dir) = test_db().await;
        let conv_id = conv(&db).await;

        let u1 = send(&db, &conv_id, "q1").await;
        let _a1 = reply(&db, &conv_id, &u1, "first take").await;

        // Regenerate shape: rewind to the user message, then a fresh
        // assistant reply parents onto it.
        db.rewind_active_to(&conv_id, &u1.id).await.unwrap();
        let a2 = reply(&db, &conv_id, &u1, "second take").await;
        assert_eq!(a2.parent_id.as_deref(), Some(u1.id.as_str()));

        assert_eq!(path_contents(&db, &conv_id).await, ["q1", "second take"]);

        let groups = db.get_sibling_groups(&conv_id).await.unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].parent_id.as_deref(), Some(u1.id.as_str()));
    }

    #[tokio::test]
    async fn branch_switch_lands_on_newest_leaf_of_that_branch() {
        let (db, _dir) = test_db().await;
        let conv_id = conv(&db).await;

        let u1 = send(&db, &conv_id, "q1").await;
        let a1 = reply(&db, &conv_id, &u1, "a1").await;
        let u2 = send(&db, &conv_id, "q2").await;
        let _a2 = reply(&db, &conv_id, &u2, "a2").await;

        // Switch to a1 (mid-branch): the leaf descends to the branch tip,
        // which is a2's line — i.e. no-op while a1's branch is active.
        let leaf = db.set_active_message(&conv_id, &a1.id).await.unwrap();
        assert_eq!(leaf.id, _a2.id);

        // Rewind to u1, then switch to a1: the newest leaf under a1 is u2's
        // line only if u2 descends from a1 — it does, so this still lands
        // on a2. To exercise descent, grow a true sibling branch instead.
        db.rewind_active_to(&conv_id, &u1.id).await.unwrap();
        let _alt = reply(&db, &conv_id, &u1, "alt answer").await;
        assert_eq!(path_contents(&db, &conv_id).await, ["q1", "alt answer"]);

        // Switching to a1 must land on the tip of a1's line (a2), not a1.
        let leaf = db.set_active_message(&conv_id, &a1.id).await.unwrap();
        assert_eq!(leaf.id, _a2.id);
        assert_eq!(path_contents(&db, &conv_id).await, ["q1", "a1", "q2", "a2"]);
    }

    #[tokio::test]
    async fn delete_subtree_falls_back_to_live_ancestor() {
        let (db, _dir) = test_db().await;
        let conv_id = conv(&db).await;

        let u1 = send(&db, &conv_id, "q1").await;
        let _a1 = reply(&db, &conv_id, &u1, "a1").await;
        let u2 = send(&db, &conv_id, "q2").await;
        let _a2 = reply(&db, &conv_id, &u2, "a2").await;

        db.delete_messages_from(&conv_id, &u2.id).await.unwrap();

        // Active leaf fell back to the pre-branch tip; the off-branch
        // sibling line stays untouched.
        assert_eq!(path_contents(&db, &conv_id).await, ["q1", "a1"]);
    }

    /// A parent cycle is creatable only through pathological merges (no FK
    /// on parent_id). Every walk must terminate on it.
    async fn seed_parent_cycle(db: &Database, conv_id: &str) -> (Message, Message) {
        let u1 = send(db, conv_id, "q1").await;
        let a1 = reply(db, conv_id, &u1, "a1").await;
        // u1 <-> a1: a1 already parents onto u1; link u1 back onto a1.
        sqlx::query("UPDATE messages SET parent_id = ? WHERE id = ?")
            .bind(&a1.id)
            .bind(&u1.id)
            .execute(db.pool())
            .await
            .unwrap();
        (u1, a1)
    }

    #[tokio::test]
    async fn set_active_message_terminates_on_parent_cycle() {
        let (db, _dir) = test_db().await;
        let conv_id = conv(&db).await;
        let (u1, _a1) = seed_parent_cycle(&db, &conv_id).await;

        // Would spin forever without the visited set.
        let leaf = db.set_active_message(&conv_id, &u1.id).await.unwrap();
        assert!(leaf.id == u1.id || leaf.parent_id.is_some());
    }

    #[tokio::test]
    async fn delete_messages_from_terminates_on_parent_cycle() {
        let (db, _dir) = test_db().await;
        let conv_id = conv(&db).await;
        let (u1, a1) = seed_parent_cycle(&db, &conv_id).await;

        // Would expand the recursive CTE forever without the depth cap.
        db.delete_messages_from(&conv_id, &u1.id).await.unwrap();

        assert!(db.get_message(&u1.id).await.unwrap().is_none());
        assert!(db.get_message(&a1.id).await.unwrap().is_none());
    }

    async fn sent_by(db: &Database, conv_id: &str, sender: (&str, Option<&str>), ts: &str) {
        sqlx::query(
            "INSERT INTO messages (id, conversation_id, sender_type, sender_id, content, created_at, updated_at) \
             VALUES (?, ?, ?, ?, 'x', ?, ?)",
        )
        .bind(Uuid::now_v7().to_string())
        .bind(conv_id)
        .bind(sender.0)
        .bind(sender.1)
        .bind(ts)
        .bind(ts)
        .execute(db.pool())
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn recent_reply_senders_lists_each_sender_by_its_newest_reply() {
        let (db, _dir) = test_db().await;
        let a = conv(&db).await;
        let b = conv(&db).await;
        sent_by(&db, &a, ("model", Some("m1")), "2026-01-01T00:00:01Z").await;
        sent_by(&db, &b, ("assistant", Some("as1")), "2026-01-01T00:00:02Z").await;
        sent_by(&db, &a, ("model", Some("m1")), "2026-01-01T00:00:03Z").await;
        // User turns and replies without a sender never count
        sent_by(&db, &a, ("user", None), "2026-01-01T00:00:04Z").await;
        sent_by(&db, &a, ("assistant", None), "2026-01-01T00:00:05Z").await;

        let senders = db.recent_reply_senders(10).await.unwrap();
        let ids: Vec<_> = senders
            .iter()
            .map(|s| (s.sender_type.as_str(), s.sender_id.as_str()))
            .collect();
        assert_eq!(ids, vec![("model", "m1"), ("assistant", "as1")]);
        assert_eq!(senders[0].last_reply_at, "2026-01-01T00:00:03Z");

        assert_eq!(db.recent_reply_senders(1).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn recent_reply_senders_skips_deleted_and_translation_scratch_replies() {
        let (db, _dir) = test_db().await;
        let a = conv(&db).await;
        let b = conv(&db).await;
        sent_by(&db, &a, ("model", Some("m1")), "2026-01-01T00:00:01Z").await;
        sent_by(&db, &b, ("model", Some("m2")), "2026-01-01T00:00:02Z").await;
        db.delete_conversation(&b).await.unwrap();
        let scratch = db
            .create_conversation(crate::models::CreateConversationRequest {
                id: None,
                title: super::super::conversations::TRANSLATION_SCRATCH_TITLE.into(),
            })
            .await
            .unwrap()
            .id;
        sent_by(&db, &scratch, ("model", Some("m3")), "2026-01-01T00:00:03Z").await;

        let senders = db.recent_reply_senders(10).await.unwrap();
        assert_eq!(senders.len(), 1);
        assert_eq!(senders[0].sender_id, "m1");

        db.delete_messages_in_conversation(&a).await.unwrap();
        assert!(db.recent_reply_senders(10).await.unwrap().is_empty());
    }
}
