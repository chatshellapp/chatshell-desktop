//! The models.dev capability snapshot desktop loads, refreshes and
//! persists. Parsing and resolution are the shared core's
//! ([`chatshell_agent_core::model_capabilities`]), so a model resolves the
//! same on every platform.

use chatshell_agent_core::model_capabilities::CapabilityTable;
pub use chatshell_agent_core::model_capabilities::{MODELS_DEV_URL, ModelCapabilities};
use serde::Serialize;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::RwLock;
use ts_rs::TS;

/// Provenance of the active capabilities snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum CapabilitiesSource {
    /// The copy bundled with the app.
    Bundled,
    /// A snapshot fetched from models.dev, either this session or persisted
    /// by an earlier refresh.
    ModelsDev,
    /// No usable snapshot loaded.
    None,
}

/// Version/status of the active capabilities snapshot.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct CapabilitiesCacheInfo {
    pub entry_count: usize,
    /// Newest `last_updated` across models (YYYY-MM-DD); the snapshot's data version.
    pub last_updated: Option<String>,
    pub source: CapabilitiesSource,
}

pub struct CapabilitiesCache {
    table: Arc<RwLock<CapabilityTable>>,
    source: Arc<RwLock<CapabilitiesSource>>,
}

impl Default for CapabilitiesCache {
    fn default() -> Self {
        Self::new()
    }
}

impl CapabilitiesCache {
    pub fn new() -> Self {
        Self {
            table: Arc::new(RwLock::new(CapabilityTable::default())),
            source: Arc::new(RwLock::new(CapabilitiesSource::None)),
        }
    }

    pub async fn load_from_file(path: &Path, source: CapabilitiesSource) -> anyhow::Result<Self> {
        let data = tokio::fs::read(path).await?;
        let cache = Self::new();
        let count = cache
            .set_table(CapabilityTable::from_models_dev(&data)?, source)
            .await;
        tracing::info!(
            "Loaded {} model capability entries from {}",
            count,
            path.display()
        );
        Ok(cache)
    }

    /// Load the preferred snapshot: a previously persisted refresh wins over
    /// the copy bundled with the app; a missing or corrupt persisted file
    /// falls back to the bundled resource.
    pub async fn load_preferred(persisted: &Path, bundled: &Path) -> anyhow::Result<Self> {
        // A persisted snapshot only ever comes from a models.dev refresh.
        match Self::load_from_file(persisted, CapabilitiesSource::ModelsDev).await {
            Ok(cache) => {
                tracing::info!(
                    "Using persisted model capabilities snapshot at {}",
                    persisted.display()
                );
                Ok(cache)
            }
            Err(e) => {
                tracing::warn!(
                    "Persisted model capabilities unusable ({}: {}); falling back to bundled {}",
                    persisted.display(),
                    e,
                    bundled.display()
                );
                Self::load_from_file(bundled, CapabilitiesSource::Bundled).await
            }
        }
    }

    /// Swap in a parsed snapshot, recording its origin.
    async fn set_table(&self, table: CapabilityTable, source: CapabilitiesSource) -> usize {
        let count = table.model_count();
        *self.table.write().await = table;
        *self.source.write().await = source;
        count
    }

    /// Validate a payload, persist it to `persist_path`, then install it.
    /// A malformed payload never replaces a previously persisted snapshot.
    pub async fn install_and_persist(
        &self,
        data: &[u8],
        persist_path: &Path,
    ) -> anyhow::Result<usize> {
        let table = CapabilityTable::from_models_dev(data)?;
        if let Some(parent) = persist_path.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(persist_path, data).await?;
        Ok(self.set_table(table, CapabilitiesSource::ModelsDev).await)
    }

    /// Replace all entries from a freshly fetched source and persist the raw
    /// snapshot so subsequent launches load it instead of the bundled copy.
    pub async fn refresh_from_url_persisted(
        &self,
        url: &str,
        persist_path: &Path,
    ) -> anyhow::Result<usize> {
        let resp = reqwest::get(url).await?;
        let data = resp.bytes().await?;
        self.install_and_persist(&data, persist_path).await
    }

    /// Resolve capabilities for a given provider type and model ID
    /// ([`CapabilityTable::resolve`]); unknown means capable.
    pub async fn resolve(&self, provider_type: &str, model_id: &str) -> ModelCapabilities {
        self.table.read().await.resolve(provider_type, model_id)
    }

    /// Version/status of the currently active snapshot.
    pub async fn info(&self) -> CapabilitiesCacheInfo {
        let table = self.table.read().await;
        CapabilitiesCacheInfo {
            entry_count: table.model_count(),
            last_updated: table.version().map(String::from),
            source: *self.source.read().await,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn payload(model_id: &str, tool_call: bool) -> Vec<u8> {
        serde_json::json!({
            "test-provider": {
                "models": {
                    model_id: {
                        "tool_call": tool_call,
                        "reasoning": false,
                        "limit": { "context": 4096, "output": 1024 },
                        "modalities": { "input": ["text", "image"], "output": ["text"] },
                        "last_updated": "2026-01-02"
                    }
                }
            }
        })
        .to_string()
        .into_bytes()
    }

    #[tokio::test]
    async fn load_preferred_uses_persisted_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let persisted = dir.path().join("persisted.json");
        let bundled = dir.path().join("bundled.json");
        std::fs::write(&persisted, payload("persisted-model", true)).unwrap();
        std::fs::write(&bundled, payload("bundled-model", false)).unwrap();

        let cache = CapabilitiesCache::load_preferred(&persisted, &bundled)
            .await
            .unwrap();

        assert_eq!(
            cache
                .resolve("test-provider", "persisted-model")
                .await
                .supports_tool_use,
            Some(true)
        );
        // The bundled entry must not leak through when a persisted copy exists.
        assert_eq!(
            cache
                .resolve("test-provider", "bundled-model")
                .await
                .supports_tool_use,
            None
        );
    }

    #[tokio::test]
    async fn load_preferred_falls_back_to_bundled_when_persisted_unusable() {
        let dir = tempfile::tempdir().unwrap();
        let bundled = dir.path().join("bundled.json");
        std::fs::write(&bundled, payload("bundled-model", false)).unwrap();

        // Corrupt persisted file
        let corrupt = dir.path().join("corrupt.json");
        std::fs::write(&corrupt, b"not json").unwrap();
        let cache = CapabilitiesCache::load_preferred(&corrupt, &bundled)
            .await
            .unwrap();
        assert_eq!(
            cache
                .resolve("test-provider", "bundled-model")
                .await
                .supports_tool_use,
            Some(false)
        );

        // Missing persisted file
        let missing = dir.path().join("missing.json");
        let cache = CapabilitiesCache::load_preferred(&missing, &bundled)
            .await
            .unwrap();
        assert_eq!(
            cache
                .resolve("test-provider", "bundled-model")
                .await
                .supports_tool_use,
            Some(false)
        );
    }

    #[tokio::test]
    async fn install_and_persist_validates_before_writing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("snapshots").join("models_dev.json");
        let cache = CapabilitiesCache::new();

        let count = cache
            .install_and_persist(&payload("m1", true), &path)
            .await
            .unwrap();
        assert_eq!(count, 1);
        assert!(path.is_file());

        // A malformed refresh must fail without clobbering disk or memory.
        assert!(cache.install_and_persist(b"garbage", &path).await.is_err());
        assert_eq!(
            cache.resolve("test-provider", "m1").await.supports_tool_use,
            Some(true)
        );
        let on_disk: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert!(on_disk["test-provider"]["models"]["m1"].is_object());
    }

    #[tokio::test]
    async fn info_tracks_source_entry_count_and_data_version() {
        let dir = tempfile::tempdir().unwrap();
        let bundled = dir.path().join("bundled.json");
        std::fs::write(&bundled, payload("bundled-model", false)).unwrap();

        // Fresh cache: no snapshot loaded.
        let empty = CapabilitiesCache::new();
        let info = empty.info().await;
        assert_eq!(info.entry_count, 0);
        assert_eq!(info.last_updated, None);
        assert_eq!(info.source, CapabilitiesSource::None);

        // Missing persisted file falls back to the bundled copy.
        let cache = CapabilitiesCache::load_preferred(&dir.path().join("missing.json"), &bundled)
            .await
            .unwrap();
        let info = cache.info().await;
        assert_eq!(info.entry_count, 1);
        assert_eq!(info.source, CapabilitiesSource::Bundled);
        assert_eq!(info.last_updated.as_deref(), Some("2026-01-02"));

        // A persisted refresh wins and is attributed to models.dev; the data
        // version is the newest last_updated across all models.
        let two_models = serde_json::json!({
            "test-provider": {
                "models": {
                    "old-model": { "tool_call": true, "last_updated": "2026-01-01" },
                    "new-model": { "tool_call": true, "last_updated": "2026-03-04" }
                }
            }
        });
        let persisted = dir.path().join("models_dev.json");
        std::fs::write(&persisted, two_models.to_string()).unwrap();
        let cache = CapabilitiesCache::load_preferred(&persisted, &bundled)
            .await
            .unwrap();
        let info = cache.info().await;
        assert_eq!(info.entry_count, 2);
        assert_eq!(info.source, CapabilitiesSource::ModelsDev);
        assert_eq!(info.last_updated.as_deref(), Some("2026-03-04"));

        // An in-session refresh updates the metadata too.
        cache
            .install_and_persist(&payload("m1", true), &persisted)
            .await
            .unwrap();
        let info = cache.info().await;
        assert_eq!(info.entry_count, 1);
        assert_eq!(info.source, CapabilitiesSource::ModelsDev);
    }
}
