import * as React from 'react'
import { useModelStore } from '@/stores/modelStore'
import type { Provider } from '@/types'
import type { LLMProvider, ModelItem } from './types'
import { isCustomProviderType } from './types'
import { draftSlotKey, isDraftDirty, type ProviderDraft } from './providerDrafts'

export interface UseProviderDataReturn {
  existingProvider: Provider | null
  storeProviders: Provider[]
  isDataLoaded: boolean
  loadExistingData: () => void
  /**
   * Drops the form's unsaved edits instead of keeping them as a draft when
   * the next provider switch happens. Called when a new provider is saved,
   * so the Add Provider form starts blank again.
   */
  discardDraftOnNextSwitch: () => void
}

interface UseProviderDataParams {
  open: boolean
  selectedProvider: LLMProvider
  editingCustomProviderId: string | null
  setApiKey: (key: string) => void
  setApiBaseUrl: (url: string) => void
  setProviderName: (name: string) => void
  setApiStyle: (style: string) => void
  setCompatibilityType: (type: string) => void
  setModels: React.Dispatch<React.SetStateAction<ModelItem[]>>
  setOriginalModelNames: React.Dispatch<React.SetStateAction<Record<string, string>>>
  setOriginalModelIds: React.Dispatch<React.SetStateAction<Record<string, string>>>
  setModelsToDelete: React.Dispatch<React.SetStateAction<string[]>>
  /** The form as currently shown, kept as a draft when switching away. */
  form: ProviderDraft
}

/**
 * Loads and manages existing provider data from the store
 */
export function useProviderData({
  open,
  selectedProvider,
  editingCustomProviderId,
  setApiKey,
  setApiBaseUrl,
  setProviderName,
  setApiStyle,
  setCompatibilityType,
  setModels,
  setOriginalModelNames,
  setOriginalModelIds,
  setModelsToDelete,
  form,
}: UseProviderDataParams): UseProviderDataReturn {
  const loadAll = useModelStore((state) => state.loadAll)
  const storeProviders = useModelStore((state) => state.providers)
  const storeModels = useModelStore((state) => state.models)
  const [isDataLoaded, setIsDataLoaded] = React.useState(false)
  const [existingProvider, setExistingProvider] = React.useState<Provider | null>(null)

  // Unsaved edits per provider (see `draftSlotKey`), in memory only. They
  // live while the settings are open; closing them discards every draft.
  const draftsRef = React.useRef(new Map<string, ProviderDraft>())
  // What the loader last filled the form with, to tell edits from loaded data.
  const baselineRef = React.useRef<ProviderDraft | null>(null)
  const loadedSlotRef = React.useRef<string | null>(null)
  const discardNextRef = React.useRef(false)
  const formRef = React.useRef(form)
  // Runs before the loader below, so on a switch it still holds the form of
  // the provider being left: the loader's own updates land a render later.
  React.useEffect(() => {
    formRef.current = form
  })

  // Load data when dialog opens
  React.useEffect(() => {
    if (open) {
      setIsDataLoaded(false)
      loadAll().then(() => setIsDataLoaded(true))
    } else {
      setIsDataLoaded(false)
      draftsRef.current.clear()
      baselineRef.current = null
      loadedSlotRef.current = null
      discardNextRef.current = false
    }
  }, [open, loadAll])

  // Load existing provider data when provider type changes OR data is loaded
  React.useEffect(() => {
    if (!isDataLoaded) return

    // Switching providers: keep the edits of the one being left as a draft.
    const slot = draftSlotKey(selectedProvider, editingCustomProviderId)
    const leftSlot = loadedSlotRef.current
    if (leftSlot !== null && leftSlot !== slot) {
      if (discardNextRef.current) {
        discardNextRef.current = false
      } else if (baselineRef.current && isDraftDirty(formRef.current, baselineRef.current)) {
        draftsRef.current.set(leftSlot, formRef.current)
      }
    }
    loadedSlotRef.current = slot

    // Reset tracking state
    setModelsToDelete([])
    setOriginalModelNames({})
    setOriginalModelIds({})

    let existing: Provider | undefined

    if (editingCustomProviderId) {
      // Editing an existing custom provider by ID
      existing = storeProviders.find((p) => p.id === editingCustomProviderId)
    } else if (!isCustomProviderType(selectedProvider.id)) {
      // Built-in: match by provider_type (singleton)
      existing = storeProviders.find((p) => p.provider_type === selectedProvider.id)
    }
    // For custom provider types without editingCustomProviderId, we're creating a new one

    setExistingProvider(existing || null)

    let loaded: ProviderDraft
    if (existing) {
      const existingModels = storeModels
        .filter((m) => m.provider_id === existing!.id && !m.is_deleted)
        .map((m) => ({
          id: m.id,
          displayName: m.name,
          modelId: m.model_id,
          isExisting: true,
        }))

      const nameMap: Record<string, string> = {}
      const idMap: Record<string, string> = {}
      existingModels.forEach((m) => {
        nameMap[m.id] = m.displayName
        idMap[m.id] = m.modelId
      })
      setOriginalModelNames(nameMap)
      setOriginalModelIds(idMap)

      loaded = {
        apiKey: existing.api_key || '',
        apiBaseUrl: existing.base_url || selectedProvider.baseUrl,
        providerName: existing.name,
        apiStyle: existing.api_style || 'chat_completions',
        compatibilityType: existing.provider_type === 'custom_anthropic' ? 'anthropic' : 'openai',
        models: existingModels,
        modelsToDelete: [],
      }
    } else {
      loaded = {
        apiKey: '',
        apiBaseUrl: selectedProvider.baseUrl,
        providerName: '',
        apiStyle: 'chat_completions',
        compatibilityType: 'openai',
        models: [],
        modelsToDelete: [],
      }
    }
    baselineRef.current = loaded

    // Coming back to a provider with unsaved edits: restore them.
    const draft = draftsRef.current.get(slot)
    draftsRef.current.delete(slot)
    const shown = draft ?? loaded
    setApiKey(shown.apiKey)
    setApiBaseUrl(shown.apiBaseUrl)
    setProviderName(shown.providerName)
    setApiStyle(shown.apiStyle)
    setCompatibilityType(shown.compatibilityType)
    setModels(shown.models)
    setModelsToDelete(shown.modelsToDelete)
  }, [
    selectedProvider,
    editingCustomProviderId,
    storeProviders,
    storeModels,
    isDataLoaded,
    setApiKey,
    setApiBaseUrl,
    setProviderName,
    setApiStyle,
    setCompatibilityType,
    setModels,
    setOriginalModelNames,
    setOriginalModelIds,
    setModelsToDelete,
  ])

  const loadExistingData = React.useCallback(() => {
    loadAll().then(() => setIsDataLoaded(true))
  }, [loadAll])

  const discardDraftOnNextSwitch = React.useCallback(() => {
    discardNextRef.current = true
  }, [])

  return {
    existingProvider,
    storeProviders,
    isDataLoaded,
    loadExistingData,
    discardDraftOnNextSwitch,
  }
}
