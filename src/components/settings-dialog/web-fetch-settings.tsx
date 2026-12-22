// Settings > Web Fetch: fetch pages locally (with a chosen browser tier) or
// through the Jina Reader API.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { Cloud, Eye, EyeOff, HardDrive } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { logger } from '@/lib/logger'
import { useSettingsStore } from '@/stores/settingsStore'
import type { WebFetchLocalMethod, WebFetchMode } from '@/types'
import { ObscuraInstallHint } from './obscura-install-hint'
import { SettingsGroup, SettingsPage, SettingsRow } from './settings-layout'
import { SettingsSelect, type SettingsSelectOption } from './settings-select'

// Label and description keys per fetch strategy. Record<> forces
// exhaustiveness: adding a WebFetchLocalMethod variant without copy here is a
// compile error.
const FETCH_METHOD_COPY: Record<WebFetchLocalMethod, { label: string; description: string }> = {
  auto: { label: 'auto', description: 'tryHttpFirst' },
  obscura: { label: 'alwaysUseObscura', description: 'obscuraSkipHttp' },
  fetch: { label: 'alwaysUseFetch', description: 'fasterMayFail' },
  webview: { label: 'alwaysUseWebview', description: 'webviewSkipHttp' },
  headless: { label: 'alwaysUseChrome', description: 'chromeHeaviest' },
}

export function WebFetchSettings() {
  const { t } = useTranslation('settings')
  const getMode = useSettingsStore((state) => state.getWebFetchMode)
  const saveMode = useSettingsStore((state) => state.setWebFetchMode)
  const getLocalMethod = useSettingsStore((state) => state.getWebFetchLocalMethod)
  const saveLocalMethod = useSettingsStore((state) => state.setWebFetchLocalMethod)
  const getJinaApiKey = useSettingsStore((state) => state.getJinaApiKey)
  const saveJinaApiKey = useSettingsStore((state) => state.setJinaApiKey)

  const [mode, setMode] = useState<WebFetchMode>('local')
  const [localMethod, setLocalMethod] = useState<WebFetchLocalMethod>('auto')
  const [obscuraAvailable, setObscuraAvailable] = useState(false)
  const [chromeAvailable, setChromeAvailable] = useState(false)
  const [jinaApiKey, setJinaApiKey] = useState('')
  const [savedJinaApiKey, setSavedJinaApiKey] = useState('')
  const [showJinaApiKey, setShowJinaApiKey] = useState(false)

  useEffect(() => {
    const load = async () => {
      try {
        setMode(await getMode())
        setLocalMethod(await getLocalMethod())
        const key = (await getJinaApiKey()) ?? ''
        setJinaApiKey(key)
        setSavedJinaApiKey(key)
        setObscuraAvailable(await invoke<boolean>('is_obscura_available'))
        setChromeAvailable(await invoke<boolean>('is_chrome_available'))
      } catch (error) {
        logger.error('Failed to load web fetch settings:', error)
      }
    }
    void load()
  }, [getMode, getLocalMethod, getJinaApiKey])

  const handleModeChange = async (next: WebFetchMode) => {
    setMode(next)
    try {
      await saveMode(next)
    } catch (error) {
      logger.error('Failed to save web fetch mode:', error)
      toast.error(t('saveFailed'))
    }
  }

  const handleLocalMethodChange = async (next: WebFetchLocalMethod) => {
    setLocalMethod(next)
    try {
      await saveLocalMethod(next)
    } catch (error) {
      logger.error('Failed to save web fetch local method:', error)
      toast.error(t('saveFailed'))
    }
  }

  const handleJinaApiKeyBlur = async () => {
    if (jinaApiKey === savedJinaApiKey) return
    try {
      await saveJinaApiKey(jinaApiKey)
      setSavedJinaApiKey(jinaApiKey)
      toast.success(t('jinaApiKeySaved'))
    } catch (error) {
      logger.error('Failed to save Jina API key:', error)
      toast.error(t('saveFailed'))
    }
  }

  // Strategies whose engine is missing on this machine are not offered,
  // unless already chosen (so the picker never shows a blank value).
  const offered = (method: WebFetchLocalMethod) =>
    method === localMethod ||
    (method === 'obscura' ? obscuraAvailable : method === 'headless' ? chromeAvailable : true)
  const methodOptions: SettingsSelectOption<WebFetchLocalMethod>[] = (
    Object.keys(FETCH_METHOD_COPY) as WebFetchLocalMethod[]
  )
    .filter(offered)
    .map((method) => ({
      value: method,
      label: t(FETCH_METHOD_COPY[method].label),
      description: t(FETCH_METHOD_COPY[method].description),
    }))

  return (
    <SettingsPage section="webFetch">
      <SettingsGroup>
        <SettingsRow
          label={t('fetchMode')}
          description={t('fetchModeDescription')}
          control={
            <SegmentedControl
              value={mode}
              onValueChange={(value) => void handleModeChange(value as WebFetchMode)}
              aria-label={t('fetchMode')}
            >
              <SegmentedControlItem value="local">
                <HardDrive />
                {t('local')}
              </SegmentedControlItem>
              <SegmentedControlItem value="api">
                <Cloud />
                {t('api')}
              </SegmentedControlItem>
            </SegmentedControl>
          }
        />

        {mode === 'local' && (
          <SettingsRow
            label={t('fetchStrategy')}
            description={t(FETCH_METHOD_COPY[localMethod].description)}
            htmlFor="web-fetch-strategy"
            control={
              <SettingsSelect
                id="web-fetch-strategy"
                value={localMethod}
                options={methodOptions}
                onValueChange={(method) => void handleLocalMethodChange(method)}
              />
            }
          />
        )}

        {mode === 'api' && (
          <>
            <SettingsRow
              label={t('apiProvider')}
              description="https://r.jina.ai/"
              control={<span className="text-sm text-muted-foreground">{t('jinaReader')}</span>}
            />
            <SettingsRow
              label={t('jinaApiKeyOptional')}
              description={t('jinaApiKeyDescription')}
              htmlFor="jina-api-key"
            >
              <div className="relative">
                <Input
                  id="jina-api-key"
                  type={showJinaApiKey ? 'text' : 'password'}
                  placeholder={t('enterJinaApiKey')}
                  value={jinaApiKey}
                  onChange={(event) => setJinaApiKey(event.target.value)}
                  onBlur={() => void handleJinaApiKeyBlur()}
                  className="pr-10 font-mono"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute top-0 right-0 h-full px-3 hover:bg-transparent"
                  aria-label={showJinaApiKey ? t('hideApiKey') : t('showApiKey')}
                  onClick={() => setShowJinaApiKey(!showJinaApiKey)}
                >
                  {showJinaApiKey ? (
                    <EyeOff className="size-4 text-muted-foreground" />
                  ) : (
                    <Eye className="size-4 text-muted-foreground" />
                  )}
                </Button>
              </div>
            </SettingsRow>
          </>
        )}
      </SettingsGroup>

      {/* Obscura install guidance: shown in local mode while the binary is absent */}
      {mode === 'local' && !obscuraAvailable && <ObscuraInstallHint />}
    </SettingsPage>
  )
}
