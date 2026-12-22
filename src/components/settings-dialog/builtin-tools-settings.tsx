// Settings > Built-in Tools: global on/off switch per built-in tool.

import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Wrench } from 'lucide-react'

import { BuiltinToolIcon } from '@/components/builtin-tool-icon'
import { Switch } from '@/components/ui/switch'
import { logger } from '@/lib/logger'
import { useMcpStore } from '@/stores/mcpStore'
import { isBuiltinTool, sortBuiltinTools } from '@/types'
import {
  BulkToggleMenu,
  SettingsEmpty,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsRowsSkeleton,
} from './settings-layout'

export function BuiltinToolsSettings() {
  const { t } = useTranslation('settings')
  const tools = useMcpStore((state) => state.servers)
  const isLoading = useMcpStore((state) => state.isLoading)
  const ensureLoaded = useMcpStore((state) => state.ensureLoaded)
  const toggleTool = useMcpStore((state) => state.toggleServer)
  const setAllEnabled = useMcpStore((state) => state.setAllEnabled)

  useEffect(() => {
    void ensureLoaded()
  }, [ensureLoaded])

  const builtinTools = sortBuiltinTools(tools.filter((tool) => isBuiltinTool(tool)))
  const hasTools = builtinTools.length > 0

  const handleToggle = async (id: string) => {
    try {
      await toggleTool(id)
    } catch (error) {
      logger.error('Failed to toggle built-in tool:', error)
      toast.error(t('saveFailed'))
    }
  }

  return (
    <SettingsPage
      section="builtInTools"
      actions={
        hasTools && (
          <BulkToggleMenu
            allEnabled={builtinTools.every((tool) => tool.is_enabled)}
            allDisabled={builtinTools.every((tool) => !tool.is_enabled)}
            onSetAll={(enabled) => void setAllEnabled('builtin', enabled)}
          />
        )
      }
    >
      {hasTools ? (
        <SettingsGroup>
          {builtinTools.map((tool) => (
            <SettingsRow
              key={tool.id}
              htmlFor={`builtin-tool-${tool.id}`}
              media={
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/60">
                  <BuiltinToolIcon toolId={tool.id} className="size-4 text-muted-foreground" />
                </div>
              }
              label={tool.name}
              description={tool.description}
              control={
                <Switch
                  id={`builtin-tool-${tool.id}`}
                  checked={tool.is_enabled}
                  onCheckedChange={() => void handleToggle(tool.id)}
                />
              }
            />
          ))}
        </SettingsGroup>
      ) : isLoading ? (
        <SettingsRowsSkeleton rows={5} />
      ) : (
        <SettingsEmpty
          icon={Wrench}
          title={t('noBuiltInToolsAvailable')}
          description={t('builtinToolsEmptyDescription')}
        />
      )}
    </SettingsPage>
  )
}
