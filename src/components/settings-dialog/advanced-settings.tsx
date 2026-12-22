// Settings > Advanced: log levels and storage, and the model capabilities
// database.

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { FolderOpen, RefreshCw, Stethoscope } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { invalidateCapabilitiesCache } from '@/hooks/useModelCapabilities'
import { logger } from '@/lib/logger'
import { formatBytes } from '@/lib/utils'
import { useConversationStore } from '@/stores/conversation'
import { useSettingsStore } from '@/stores/settingsStore'
import type { CapabilitiesCacheInfo, LogLevel } from '@/types'
import { SettingsGroup, SettingsPage, SettingsRow } from './settings-layout'
import { SettingsSelect } from './settings-select'

interface LogStorageInfo {
  total_bytes: number
  file_count: number
}

const LOG_LEVELS: LogLevel[] = ['trace', 'debug', 'info', 'warn', 'error']
const LOG_SIZE_LIMITS_MB = [10, 50, 100, 200, 500, 0]
const DEFAULT_LOG_SIZE_LIMIT_MB = 50

interface AdvancedSettingsProps {
  /** Closes Settings, e.g. after opening a log-diagnosis conversation. */
  onClose: () => void
}

export function AdvancedSettings({ onClose }: AdvancedSettingsProps) {
  const { t } = useTranslation('settings')
  const getSetting = useSettingsStore((state) => state.getSetting)
  const getLogLevelRust = useSettingsStore((state) => state.getLogLevelRust)
  const saveLogLevelRust = useSettingsStore((state) => state.setLogLevelRust)
  const getLogLevelTypeScript = useSettingsStore((state) => state.getLogLevelTypeScript)
  const saveLogLevelTypeScript = useSettingsStore((state) => state.setLogLevelTypeScript)

  const [rustLevel, setRustLevel] = useState<LogLevel>('info')
  const [tsLevel, setTsLevel] = useState<LogLevel>('info')
  const [storage, setStorage] = useState<LogStorageInfo | null>(null)
  const [maxTotalMb, setMaxTotalMb] = useState(DEFAULT_LOG_SIZE_LIMIT_MB)
  const [diagnosing, setDiagnosing] = useState(false)
  const [capabilities, setCapabilities] = useState<CapabilitiesCacheInfo | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const loadCapabilities = useCallback(async () => {
    try {
      setCapabilities(await invoke<CapabilitiesCacheInfo>('get_capabilities_cache_info'))
    } catch (error) {
      logger.error('Failed to load capabilities cache info:', error)
    }
  }, [])

  useEffect(() => {
    const load = async () => {
      try {
        setRustLevel(await getLogLevelRust())
        setTsLevel(await getLogLevelTypeScript())
        const limit = await getSetting('log_max_total_mb')
        setMaxTotalMb(limit ? Number(limit) : DEFAULT_LOG_SIZE_LIMIT_MB)
        setStorage(await invoke<LogStorageInfo>('get_log_storage_info'))
      } catch (error) {
        logger.error('Failed to load logging settings:', error)
      }
    }
    void load()
    void loadCapabilities()
  }, [getSetting, getLogLevelRust, getLogLevelTypeScript, loadCapabilities])

  const levelOptions = LOG_LEVELS.map((level) => ({
    value: level,
    label: <span className="capitalize">{level}</span>,
    description: t(`logLevels.${level}`),
  }))

  const handleLevelChange = async (
    level: LogLevel,
    setLocal: (level: LogLevel) => void,
    save: (level: LogLevel) => Promise<void>
  ) => {
    setLocal(level)
    try {
      await save(level)
    } catch (error) {
      logger.error('Failed to save log level:', error)
      toast.error(t('saveFailed'))
    }
  }

  const handleSizeLimitChange = async (mb: number) => {
    setMaxTotalMb(mb)
    try {
      setStorage(await invoke<LogStorageInfo>('set_log_max_total_mb', { maxTotalMb: mb }))
    } catch (error) {
      logger.error('Failed to save log size limit:', error)
      toast.error(t('logSizeLimitSaveFailed'))
    }
  }

  const handleOpenLogsDirectory = async () => {
    try {
      await invoke('open_logs_directory')
    } catch (error) {
      logger.error('Failed to open logs directory:', error)
      toast.error(String(error))
    }
  }

  const handleDiagnoseLogs = async () => {
    setDiagnosing(true)
    try {
      const paths = await invoke<string[]>('get_today_log_paths')
      if (paths.length === 0) {
        toast.info(t('logDiagnosisEmpty'))
        return
      }
      const conversationStore = useConversationStore.getState()
      conversationStore.setPendingInput(t('logDiagnosisPrompt', { paths: paths.join('\n') }))
      await conversationStore.openDraftConversation()
      onClose()
    } catch (error) {
      logger.error('Failed to start log diagnosis:', error)
      toast.error(t('logDiagnosisFailed'))
    } finally {
      setDiagnosing(false)
    }
  }

  const handleRefreshCapabilities = async () => {
    setRefreshing(true)
    try {
      const count = await invoke<number>('refresh_capabilities_cache')
      invalidateCapabilitiesCache()
      await loadCapabilities()
      logger.info(`Refreshed capabilities: ${count} entries`)
      toast.success(t('capabilitiesRefreshSuccess', { count }))
    } catch (error) {
      logger.error('Failed to refresh capabilities:', error)
      toast.error(t('capabilitiesRefreshError'))
    } finally {
      setRefreshing(false)
    }
  }

  const capabilitiesSource =
    capabilities?.source === 'bundled'
      ? t('capabilitiesSourceBundled')
      : capabilities?.source === 'models_dev'
        ? t('capabilitiesSourceModelsDev')
        : t('capabilitiesSourceUnavailable')

  return (
    <SettingsPage section="advanced">
      <SettingsGroup title={t('loggingGroup')} footer={t('logStorageDescription')}>
        <SettingsRow
          label={t('backendLogLevel')}
          description={t('logLevelDescription', { type: t('backendType') })}
          htmlFor="log-level-backend"
          control={
            <SettingsSelect
              id="log-level-backend"
              value={rustLevel}
              options={levelOptions}
              onValueChange={(level) =>
                void handleLevelChange(level, setRustLevel, saveLogLevelRust)
              }
            />
          }
        />
        <SettingsRow
          label={t('frontendLogLevel')}
          description={t('logLevelDescription', { type: t('frontendType') })}
          htmlFor="log-level-frontend"
          control={
            <SettingsSelect
              id="log-level-frontend"
              value={tsLevel}
              options={levelOptions}
              onValueChange={(level) =>
                void handleLevelChange(level, setTsLevel, saveLogLevelTypeScript)
              }
            />
          }
        />
        <SettingsRow
          label={t('logSizeLimit')}
          description={t('logSizeLimitDescription')}
          htmlFor="log-size-limit"
          control={
            <SettingsSelect
              id="log-size-limit"
              value={String(maxTotalMb)}
              // A hand-set limit outside the presets stays selectable.
              options={[...new Set([...LOG_SIZE_LIMITS_MB, maxTotalMb])].map((mb) => ({
                value: String(mb),
                label: mb === 0 ? t('logSizeUnlimited') : t('logSizeLimitValue', { mb }),
              }))}
              onValueChange={(mb) => void handleSizeLimitChange(Number(mb))}
            />
          }
        />
        <SettingsRow
          label={t('logStorage')}
          description={
            storage
              ? t('logStorageSize', {
                  size: formatBytes(storage.total_bytes),
                  count: storage.file_count,
                })
              : t('logStorageUnknown')
          }
          control={
            <>
              <Button variant="outline" size="sm" onClick={() => void handleOpenLogsDirectory()}>
                <FolderOpen className="size-4" />
                {t('openLogsDirectory')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={diagnosing}
                onClick={() => void handleDiagnoseLogs()}
              >
                <Stethoscope className={`size-4 ${diagnosing ? 'animate-pulse' : ''}`} />
                {t('diagnoseLogs')}
              </Button>
            </>
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t('modelDataGroup')}>
        <SettingsRow
          label={t('modelCapabilitiesDatabase')}
          description={
            <div className="grid gap-1">
              <span>{t('modelCapabilitiesDatabaseDescription')}</span>
              {capabilities && (
                <span className="text-foreground/80">
                  {t('modelCapabilitiesDatabaseStatus', {
                    count: capabilities.entry_count,
                    date: capabilities.last_updated ?? '—',
                    source: capabilitiesSource,
                  })}
                </span>
              )}
            </div>
          }
          control={
            <Button
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void handleRefreshCapabilities()}
            >
              <RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
              {t('refreshFromModelsDev')}
            </Button>
          }
        />
      </SettingsGroup>
    </SettingsPage>
  )
}
