import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { logger } from '@/lib/logger'
import type { Model, Provider, ReasoningLevel } from '@/types'

const NO_LEVELS: ReasoningLevel[] = []

const cache = new Map<string, ReasoningLevel[]>()

function cacheKey(provider: Provider, modelId: string): string {
  return `${provider.provider_type}::${provider.api_style ?? ''}::${modelId}`
}

/**
 * The reasoning levels a model takes, least reasoning first (resolved by the
 * core from the provider's wire and the model). Empty while loading, on
 * error, and for models without a known reasoning control.
 */
export function useReasoningLevels(
  model: Model | null | undefined,
  provider: Provider | null | undefined
): ReasoningLevel[] {
  const key = model && provider ? cacheKey(provider, model.model_id) : null
  const [loaded, setLoaded] = useState<{ key: string; levels: ReasoningLevel[] } | null>(null)

  useEffect(() => {
    if (!key || !model || !provider || cache.has(key)) return
    let cancelled = false
    invoke<ReasoningLevel[]>('get_reasoning_levels', {
      providerType: provider.provider_type,
      apiStyle: provider.api_style ?? null,
      modelId: model.model_id,
    })
      .then((levels) => {
        cache.set(key, levels)
        if (!cancelled) setLoaded({ key, levels })
      })
      .catch((error) => {
        logger.error('Failed to get reasoning levels:', error)
      })
    return () => {
      cancelled = true
    }
  }, [key, model, provider])

  if (!key) return NO_LEVELS
  return cache.get(key) ?? (loaded?.key === key ? loaded.levels : NO_LEVELS)
}
