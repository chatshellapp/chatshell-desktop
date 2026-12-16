//! Model lists for the provider settings, fetched through the shared core
//! (`chatshell_agent_core::provider_models`), which covers every provider.

use anyhow::Result;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ModelInfo {
    pub id: String,
    pub name: String,
    #[ts(optional)]
    pub description: Option<String>,
    #[ts(optional)]
    pub context_length: Option<i64>,
    #[ts(optional)]
    pub pricing: Option<ModelPricing>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ModelPricing {
    #[ts(optional)]
    pub prompt: Option<f64>,
    #[ts(optional)]
    pub completion: Option<f64>,
}

impl From<chatshell_agent_core::RemoteModel> for ModelInfo {
    fn from(model: chatshell_agent_core::RemoteModel) -> Self {
        let pricing =
            (model.prompt_price.is_some() || model.completion_price.is_some()).then(|| {
                ModelPricing {
                    prompt: model.prompt_price,
                    completion: model.completion_price,
                }
            });
        Self {
            id: model.id,
            name: model.name,
            description: model.description,
            context_length: model.context_length.map(i64::from),
            pricing,
        }
    }
}

/// Fetch the chat models of a provider. `api_style` matters only for
/// providers whose user picks the OpenAI API surface.
pub async fn fetch_models(
    provider_type: &str,
    api_key: Option<String>,
    base_url: Option<String>,
    api_style: Option<String>,
) -> Result<Vec<ModelInfo>> {
    let provider = chatshell_agent_core::ProviderConfig {
        provider_type: provider_type.to_string(),
        api_key,
        base_url,
        api_style,
    };
    let models = chatshell_agent_core::list_models(&provider).await?;
    Ok(models.into_iter().map(ModelInfo::from).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_models_keep_prices_and_context() {
        let model = ModelInfo::from(chatshell_agent_core::RemoteModel {
            id: "a/b".into(),
            name: "B".into(),
            description: None,
            context_length: Some(1000),
            prompt_price: Some(0.5),
            completion_price: None,
        });
        assert_eq!(model.context_length, Some(1000));
        let pricing = model.pricing.expect("prices carry over");
        assert_eq!(pricing.prompt, Some(0.5));
        assert_eq!(pricing.completion, None);
    }

    #[test]
    fn models_without_prices_have_no_pricing() {
        let model = ModelInfo::from(chatshell_agent_core::RemoteModel {
            id: "m".into(),
            name: "M".into(),
            description: None,
            context_length: None,
            prompt_price: None,
            completion_price: None,
        });
        assert!(model.pricing.is_none());
    }
}
