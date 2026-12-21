import { invoke } from '@tauri-apps/api/core'
import { isCustomProviderType, type ModelInfo } from './types'
import { isSupportedFetchProvider, requiresApiKey, requiresBaseUrl } from './constants'
import i18n from '@/lib/i18n'

export interface ListProviderModelsParams {
  /** Resolved provider type (see `resolveProviderType`). */
  providerType: string
  /** Display name, used in error messages. */
  providerName: string
  apiKey: string
  apiBaseUrl: string
  apiStyle?: string
}

/**
 * Lists a provider's chat models through the shared Rust core
 * (`fetch_provider_models`). Checks first that the form holds what the
 * provider needs, so the error names the missing field. Throws on failure.
 */
export async function listProviderModels({
  providerType,
  providerName,
  apiKey,
  apiBaseUrl,
  apiStyle,
}: ListProviderModelsParams): Promise<ModelInfo[]> {
  const isCustom = isCustomProviderType(providerType)
  if (!isSupportedFetchProvider(providerType)) {
    throw new Error(
      i18n.t('providers:fetchModels.modelFetchingNotSupported', { provider: providerName })
    )
  }
  const key = apiKey.trim()
  if (requiresApiKey(providerType) && !key) {
    throw new Error(
      isCustom
        ? i18n.t('providers:fetchModels.apiKeyRequired')
        : i18n.t('providers:fetchModels.apiKeyRequiredForProvider', { provider: providerName })
    )
  }
  const baseUrl = apiBaseUrl.trim()
  if (requiresBaseUrl(providerType) && !baseUrl) {
    throw new Error(
      isCustom
        ? i18n.t('providers:fetchModels.baseUrlRequiredCustom')
        : i18n.t('providers:fetchModels.baseUrlRequired', { provider: providerName })
    )
  }

  return invoke<ModelInfo[]>('fetch_provider_models', {
    providerType,
    apiKey: key || null,
    baseUrl: baseUrl || null,
    apiStyle: providerType === 'custom_openai' && apiStyle ? apiStyle : null,
  })
}
