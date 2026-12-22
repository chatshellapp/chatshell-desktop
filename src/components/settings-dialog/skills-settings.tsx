// Settings > Skills: global enable/disable for all skills, rescanning, and
// which directories are scanned for skills. Skills themselves are browsed
// and edited in Library > Skills.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { FolderOpen, Loader2, RefreshCw } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { logger } from '@/lib/logger'
import { useSkillStore } from '@/stores/skillStore'
import { getSkillsBySource, type SkillSource } from '@/types'
import {
  BulkToggleMenu,
  SettingsGroup,
  SettingsIconButton,
  SettingsPage,
  SettingsRow,
  SettingsRowsSkeleton,
} from './settings-layout'

export function SkillsSettings() {
  const { t } = useTranslation('settings')
  const skills = useSkillStore((state) => state.skills)
  const isLoading = useSkillStore((state) => state.isLoading)
  const scanSkills = useSkillStore((state) => state.scanSkills)
  const setAllEnabled = useSkillStore((state) => state.setAllEnabled)
  const sources = useSkillStore((state) => state.sources)
  const loadSources = useSkillStore((state) => state.loadSources)
  const setSourceEnabled = useSkillStore((state) => state.setSourceEnabled)

  const [sourcesLoaded, setSourcesLoaded] = useState(false)

  useEffect(() => {
    void scanSkills()
    void loadSources().finally(() => setSourcesLoaded(true))
  }, [scanSkills, loadSources])

  const hasSkills = skills.length > 0
  const userSources = sources.filter((source) => source.source !== 'builtin')

  const openSkillsDirectory = async (source: string) => {
    try {
      await invoke('open_skills_directory', { source })
    } catch (error) {
      logger.error('Failed to open skills directory:', error)
      toast.error(String(error))
    }
  }

  const handleSourceToggle = async (source: string, enabled: boolean) => {
    try {
      await setSourceEnabled(source, enabled)
    } catch (error) {
      logger.error('Failed to toggle skill source:', error)
      toast.error(t('saveFailed'))
    }
  }

  return (
    <SettingsPage
      section="skills"
      actions={
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void scanSkills()}
            disabled={isLoading}
          >
            {isLoading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            {t('rescan')}
          </Button>
          {hasSkills && (
            <BulkToggleMenu
              allEnabled={skills.every((skill) => skill.is_enabled)}
              allDisabled={skills.every((skill) => !skill.is_enabled)}
              onSetAll={(enabled) => void setAllEnabled(enabled)}
            />
          )}
        </>
      }
    >
      {userSources.length > 0 ? (
        <SettingsGroup
          title={t('skillSources')}
          description={t('skillSourcesDescription')}
          footer={t('skillsManagedInLibrary')}
        >
          {userSources.map((source) => {
            const switchId = `skill-source-${source.source}`
            const count = getSkillsBySource(skills, source.source as SkillSource).length
            return (
              <SettingsRow
                key={source.source}
                htmlFor={source.always_on ? undefined : switchId}
                label={
                  <>
                    {t(`skillSourceLabels.${source.source}`, { defaultValue: source.source })}
                    {source.enabled && (
                      <Badge variant="secondary" className="font-normal">
                        {t('skillCount', { count })}
                      </Badge>
                    )}
                  </>
                }
                description={
                  <div className="grid gap-0.5">
                    <span className="truncate font-mono">{source.path}</span>
                    <span>{source.synced ? t('skillSourceSynced') : t('skillSourceLocal')}</span>
                  </div>
                }
                control={
                  <>
                    {source.enabled && (
                      <SettingsIconButton
                        label={t('openDirectory')}
                        onClick={() => void openSkillsDirectory(source.source)}
                      >
                        <FolderOpen className="size-4" />
                      </SettingsIconButton>
                    )}
                    {source.always_on ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <div>
                            <Switch checked disabled aria-label={t('alwaysEnabled')} />
                          </div>
                        </TooltipTrigger>
                        <TooltipContent>{t('alwaysEnabled')}</TooltipContent>
                      </Tooltip>
                    ) : (
                      <Switch
                        id={switchId}
                        checked={source.enabled}
                        onCheckedChange={(checked) =>
                          void handleSourceToggle(source.source, checked === true)
                        }
                      />
                    )}
                  </>
                }
              />
            )
          })}
        </SettingsGroup>
      ) : (
        !sourcesLoaded && <SettingsRowsSkeleton rows={3} />
      )}
    </SettingsPage>
  )
}
