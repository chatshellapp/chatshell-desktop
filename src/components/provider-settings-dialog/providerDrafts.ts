import type { LLMProvider, ModelItem } from './types'
import { isCustomProviderType } from './types'

/**
 * Everything the user can change in the provider form. Kept in memory per
 * provider so switching to another provider and back does not lose edits.
 */
export interface ProviderDraft {
  apiKey: string
  apiBaseUrl: string
  providerName: string
  apiStyle: string
  compatibilityType: string
  models: ModelItem[]
  modelsToDelete: string[]
}

/**
 * The form a draft belongs to: a built-in provider, a saved custom provider,
 * or the "Add Provider" form for a new custom provider.
 */
export function draftSlotKey(
  selectedProvider: LLMProvider,
  editingCustomProviderId: string | null
): string {
  if (editingCustomProviderId) return `custom:${editingCustomProviderId}`
  if (isCustomProviderType(selectedProvider.id)) return 'custom:new'
  return `builtin:${selectedProvider.id}`
}

function normalize(draft: ProviderDraft) {
  return {
    ...draft,
    models: draft.models.map(({ id, modelId, displayName }) => ({ id, modelId, displayName })),
    modelsToDelete: [...draft.modelsToDelete].sort(),
  }
}

/** Whether the form differs from what was loaded for it. */
export function isDraftDirty(form: ProviderDraft, baseline: ProviderDraft): boolean {
  return JSON.stringify(normalize(form)) !== JSON.stringify(normalize(baseline))
}
