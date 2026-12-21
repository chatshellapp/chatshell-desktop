import { useEffect } from 'react'
import { useSettingsStore } from '@/stores/settingsStore'

// Asked for once per app run, however many tool rows mount.
let providersRequested = false

/**
 * The search engine set in Settings (its id), or the backend's region
 * default when none was chosen; `null` until that default has loaded.
 */
export function usePreferredSearchEngine(): string | null {
  // Optional chaining: partial store mocks (and early renders) lack these.
  const chosen = useSettingsStore((s) => s.settings?.search_provider)
  const providers = useSettingsStore((s) => s.searchProviders)
  const fallback = Array.isArray(providers) ? providers.find((p) => p.is_default)?.id : undefined
  const loaded = Array.isArray(providers) && providers.length > 0
  const loadSearchProviders = useSettingsStore((s) => s.loadSearchProviders)
  useEffect(() => {
    if (typeof loadSearchProviders !== 'function') return
    if (chosen || loaded || providersRequested) return
    providersRequested = true
    void loadSearchProviders()
  }, [chosen, loaded, loadSearchProviders])
  return chosen || fallback || null
}
