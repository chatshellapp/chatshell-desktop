// Settings > Permissions > Shell: which shell the bash tool runs (name,
// version, path, whether it is sandboxed) and, where there is a choice,
// which one to use. New sessions pick up a change.

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { Terminal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { logger } from '@/lib/logger'
import { IS_WINDOWS } from '@/lib/platform'
import { SettingsCard } from './settings-card'
import { SettingsSelect } from './settings-select'

/** Mirrors the backend ShellChoice (tagged by `kind`). */
export type ShellChoice =
  | { kind: 'auto' }
  | { kind: 'bash' }
  | { kind: 'zsh' }
  | { kind: 'powershell7' }
  | { kind: 'windows_powershell' }
  | { kind: 'custom'; path: string }

type ShellChoiceKind = ShellChoice['kind']

/** Mirrors the backend ShellInfo. */
export interface ShellInfo {
  name: string
  version: string | null
  path: string | null
  sandboxed: boolean
  notes: string[]
}

interface ShellView {
  info: ShellInfo | null
  choice: ShellChoice
}

const WINDOWS_KINDS: ShellChoiceKind[] = ['auto', 'powershell7', 'windows_powershell', 'custom']
const POSIX_KINDS: ShellChoiceKind[] = ['auto', 'bash', 'zsh']

function ShellSummary({ info }: { info: ShellInfo }) {
  const { t } = useTranslation('settings')
  return (
    <div className="grid gap-1.5" data-testid="shell-info">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs">
          {info.version ? `${info.name} ${info.version}` : info.name}
        </span>
        <Badge variant={info.sandboxed ? 'secondary' : 'outline'} className="text-xs">
          {info.sandboxed ? t('shellSandboxed') : t('shellNotSandboxed')}
        </Badge>
      </div>
      {info.path && (
        <p className="break-all font-mono text-xs text-muted-foreground">{info.path}</p>
      )}
      {info.notes.map((note) => (
        <p key={note} className="text-xs text-amber-700 dark:text-amber-400">
          {note}
        </p>
      ))}
    </div>
  )
}

export function ShellSettings() {
  const { t } = useTranslation('settings')
  const [view, setView] = useState<ShellView | null>(null)
  const [customPath, setCustomPath] = useState('')
  const [customKind, setCustomKind] = useState(false)

  const load = useCallback(async () => {
    try {
      const loaded = await invoke<ShellView>('get_shell_profile')
      setView(loaded)
      if (loaded.choice.kind === 'custom') {
        setCustomPath(loaded.choice.path)
        setCustomKind(true)
      }
    } catch (error) {
      logger.error('[ShellSettings] get_shell_profile failed:', error)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (choice: ShellChoice) => {
    try {
      setView(await invoke<ShellView>('set_shell_choice', { choice }))
    } catch (error) {
      logger.error('[ShellSettings] set_shell_choice failed:', error)
      toast.error(t('shellSaveFailed', { error: String(error) }))
    }
  }

  if (!view) return null
  const kind: ShellChoiceKind = customKind ? 'custom' : view.choice.kind

  return (
    <SettingsCard
      icon={Terminal}
      title={t('shell')}
      description={IS_WINDOWS ? t('shellDescriptionWindows') : t('shellDescription')}
      action={
        <SettingsSelect<ShellChoiceKind>
          value={kind}
          aria-label={t('shellChoice')}
          options={(IS_WINDOWS ? WINDOWS_KINDS : POSIX_KINDS).map((value) => ({
            value,
            label: t(`shellChoices.${value}`),
          }))}
          onValueChange={(next) => {
            if (next === 'custom') {
              setCustomKind(true)
              return
            }
            setCustomKind(false)
            void save({ kind: next })
          }}
        />
      }
    >
      {view.info ? (
        <ShellSummary info={view.info} />
      ) : (
        <p className="text-xs text-muted-foreground">{t('shellNone')}</p>
      )}
      {IS_WINDOWS && kind === 'custom' && (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void save({ kind: 'custom', path: customPath.trim() })
          }}
        >
          <Input
            value={customPath}
            onChange={(event) => setCustomPath(event.target.value)}
            placeholder="C:\Program Files\PowerShell\7\pwsh.exe"
            aria-label={t('shellCustomPath')}
            className="h-8 font-mono text-xs"
          />
          <Button type="submit" variant="outline" size="sm" disabled={!customPath.trim()}>
            {t('shellCustomSave')}
          </Button>
        </form>
      )}
    </SettingsCard>
  )
}
