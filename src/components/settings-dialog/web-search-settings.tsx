// Settings > Web Search: which search engine web search queries.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { logger } from '@/lib/logger'
import { useSettingsStore } from '@/stores/settingsStore'
import type { SearchProviderId } from '@/types'
import { SettingsGroup, SettingsPage, SettingsRow } from './settings-layout'
import { SettingsSelect } from './settings-select'

export function WebSearchSettings() {
  const { t } = useTranslation('settings')
  const getSetting = useSettingsStore((state) => state.getSetting)
  const searchProviders = useSettingsStore((state) => state.searchProviders)
  const loadSearchProviders = useSettingsStore((state) => state.loadSearchProviders)
  const setSearchProvider = useSettingsStore((state) => state.setSearchProvider)
  const [providerId, setProviderId] = useState<SearchProviderId | null>(null)

  useEffect(() => {
    const load = async () => {
      await loadSearchProviders()
      const stored = await getSetting('search_provider')
      if (stored) {
        setProviderId(stored as SearchProviderId)
        return
      }
      // No stored choice: show the region-aware default engine.
      const fallback = useSettingsStore.getState().searchProviders.find((p) => p.is_default)
      setProviderId((fallback?.id ?? 'duckduckgo') as SearchProviderId)
    }
    void load()
  }, [getSetting, loadSearchProviders])

  const handleChange = async (next: SearchProviderId) => {
    setProviderId(next)
    try {
      await setSearchProvider(next)
    } catch (error) {
      logger.error('Failed to save search provider setting:', error)
      toast.error(t('saveFailed'))
    }
  }

  return (
    <SettingsPage section="webSearch">
      <SettingsGroup>
        <SettingsRow
          label={t('searchEngine')}
          description={t('chooseSearchEngine')}
          htmlFor="search-provider"
          control={
            providerId !== null &&
            searchProviders.length > 0 && (
              <SettingsSelect
                id="search-provider"
                value={providerId}
                options={searchProviders.map((provider) => ({
                  value: provider.id as SearchProviderId,
                  label: provider.name,
                }))}
                onValueChange={(next) => void handleChange(next)}
              />
            )
          }
        />
      </SettingsGroup>
    </SettingsPage>
  )
}
