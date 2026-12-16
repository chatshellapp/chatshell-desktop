import * as React from 'react'
import { invoke } from '@tauri-apps/api/core'
import { isCustomProviderType, type LLMProvider, type ModelInfo } from './types'
import {
  isSupportedFetchProvider,
  requiresApiKey,
  requiresBaseUrl,
  resolveProviderType,
} from './constants'
import { logger } from '@/lib/logger'
import i18n from '@/lib/i18n'

export interface UseFetchModelsReturn {
  availableModels: ModelInfo[]
  isLoading: boolean
  fetchError: string | null
  fetchModalOpen: boolean
  setFetchModalOpen: (open: boolean) => void
  modelSearchQuery: string
  setModelSearchQuery: (query: string) => void
  handleFetchModels: () => Promise<void>
  handleOpenFetchModal: () => void
}

interface UseFetchModelsParams {
  selectedProvider: LLMProvider
  apiKey: string
  apiBaseUrl: string
  apiStyle?: string
  compatibilityType: string
}

/**
 * Fetches a provider's chat models. The shared Rust core lists models for
 * every provider type (`fetch_provider_models`); this hook only checks the
 * form holds what that provider needs so the error names the missing field.
 */
export function useFetchModels({
  selectedProvider,
  apiKey,
  apiBaseUrl,
  apiStyle,
  compatibilityType,
}: UseFetchModelsParams): UseFetchModelsReturn {
  const [availableModels, setAvailableModels] = React.useState<ModelInfo[]>([])
  const [isLoading, setIsLoading] = React.useState(false)
  const [fetchError, setFetchError] = React.useState<string | null>(null)
  const [fetchModalOpen, setFetchModalOpen] = React.useState(false)
  const [modelSearchQuery, setModelSearchQuery] = React.useState('')

  const handleFetchModels = React.useCallback(async () => {
    setIsLoading(true)
    setFetchError(null)
    setAvailableModels([])

    try {
      const providerType = resolveProviderType(selectedProvider.id, compatibilityType)
      const isCustom = isCustomProviderType(providerType)
      if (!isSupportedFetchProvider(providerType)) {
        throw new Error(
          i18n.t('fetchModels.modelFetchingNotSupported', { provider: selectedProvider.name })
        )
      }
      const key = apiKey.trim()
      if (requiresApiKey(providerType) && !key) {
        throw new Error(
          isCustom
            ? i18n.t('fetchModels.apiKeyRequired')
            : i18n.t('fetchModels.apiKeyRequiredForProvider', { provider: selectedProvider.name })
        )
      }
      const baseUrl = apiBaseUrl.trim()
      if (requiresBaseUrl(providerType) && !baseUrl) {
        throw new Error(
          isCustom
            ? i18n.t('fetchModels.baseUrlRequiredCustom')
            : i18n.t('fetchModels.baseUrlRequired', { provider: selectedProvider.name })
        )
      }

      const fetchedModels = await invoke<ModelInfo[]>('fetch_provider_models', {
        providerType,
        apiKey: key || null,
        baseUrl: baseUrl || null,
        apiStyle: providerType === 'custom_openai' && apiStyle ? apiStyle : null,
      })
      setAvailableModels(fetchedModels)
    } catch (error) {
      logger.error('Error fetching models:', error)
      setFetchError(error instanceof Error ? error.message : String(error))
    } finally {
      setIsLoading(false)
    }
  }, [selectedProvider, apiKey, apiBaseUrl, apiStyle, compatibilityType])

  const handleOpenFetchModal = React.useCallback(() => {
    setModelSearchQuery('')
    setFetchModalOpen(true)
    handleFetchModels()
  }, [handleFetchModels])

  return {
    availableModels,
    isLoading,
    fetchError,
    fetchModalOpen,
    setFetchModalOpen,
    modelSearchQuery,
    setModelSearchQuery,
    handleFetchModels,
    handleOpenFetchModal,
  }
}
