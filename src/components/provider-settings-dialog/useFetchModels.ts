import * as React from 'react'
import type { LLMProvider, ModelInfo } from './types'
import { resolveProviderType } from './constants'
import { listProviderModels } from './listProviderModels'
import { logger } from '@/lib/logger'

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

/** Fetches a provider's chat models for the fetch-models dialog. */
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
      const fetchedModels = await listProviderModels({
        providerType: resolveProviderType(selectedProvider.id, compatibilityType),
        providerName: selectedProvider.name,
        apiKey,
        apiBaseUrl,
        apiStyle,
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
