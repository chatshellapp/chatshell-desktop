// Shell environment settings (per device). By default commands inherit the
// user's environment, as their shell's startup files set it (rc files on
// macOS/Linux, $PROFILE on Windows), minus variables that make programs run code at start-up and
// ChatShell's own settings; secret values are masked in command output.
// Strict mode keeps the old behaviour: a fixed allowlist plus the variables
// listed here.

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { Plus, RefreshCw, SquareTerminal, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { logger } from '@/lib/logger'
import { IS_WINDOWS } from '@/lib/platform'
import { SettingsCard } from './settings-card'

type EnvMode = 'inherited' | 'strict'

interface CaptureStatus {
  state: 'captured' | 'failed' | 'not_needed' | 'not_run'
  shell: string | null
  capturedAt: number | null
  count: number
  error: string | null
}

interface BashEnvironmentView {
  mode: EnvMode
  allowlist: string[]
  passthrough: string[]
  suggestions: string[]
  passedCount: number
  withheld: string[]
  masked: string[]
  skipStartupFiles: boolean
  vsDevShell: boolean
  capture: CaptureStatus
}

interface EnvOptions {
  mode: EnvMode
  skipStartupFiles: boolean
  vsDevShell: boolean
}

const VALID_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

function NameBadges({ names }: { names: string[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {names.map((name) => (
        <Badge key={name} variant="outline" className="font-mono text-xs">
          {name}
        </Badge>
      ))}
    </div>
  )
}

function ToggleRow({
  id,
  label,
  description,
  checked,
  onCheckedChange,
}: {
  id: string
  label: string
  description: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="grid gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  )
}

function CaptureLine({ capture }: { capture: CaptureStatus }) {
  const { t } = useTranslation('settings')
  const time = capture.capturedAt
    ? new Date(capture.capturedAt * 1000).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
    : ''
  let text: string
  switch (capture.state) {
    case 'captured':
      text = t('shellEnvCaptured', {
        shell: capture.shell ?? 'shell',
        time,
        count: capture.count,
      })
      break
    case 'failed':
      text = t('shellEnvCaptureFailed', { error: capture.error ?? '' })
      break
    case 'not_needed':
      text = t('shellEnvSkipped')
      break
    default:
      text = t('shellEnvNotCaptured')
  }
  return (
    <p className="text-xs text-muted-foreground" data-testid="shell-env-capture">
      {text}
    </p>
  )
}

function StrictPassthrough({
  view,
  save,
}: {
  view: BashEnvironmentView
  save: (passthrough: string[]) => Promise<void>
}) {
  const { t } = useTranslation('settings')
  const [draft, setDraft] = useState('')

  const add = (name: string) => {
    const trimmed = name.trim()
    if (!VALID_NAME.test(trimmed)) {
      toast.error(t('bashEnvironmentInvalidName', { name: trimmed }))
      return
    }
    if (!view.passthrough.includes(trimmed)) {
      void save([...view.passthrough, trimmed])
    }
    setDraft('')
  }

  const removeName = (name: string) => {
    void save(view.passthrough.filter((entry) => entry !== name))
  }

  return (
    <>
      <div className="grid gap-1.5">
        <p className="text-xs text-muted-foreground">{t('bashEnvironmentAlways')}</p>
        <NameBadges names={view.allowlist} />
      </div>

      <div className="grid gap-1.5">
        <p className="text-xs text-muted-foreground">{t('bashEnvironmentPassthrough')}</p>
        <div className="flex flex-wrap gap-1.5" data-testid="bash-env-passthrough">
          {view.passthrough.length === 0 && (
            <span className="text-xs text-muted-foreground">{t('bashEnvironmentNone')}</span>
          )}
          {view.passthrough.map((name) => (
            <Badge key={name} variant="secondary" className="gap-1 font-mono text-xs">
              {name}
              <button
                type="button"
                aria-label={t('bashEnvironmentRemove', { name })}
                onClick={() => removeName(name)}
                className="-mr-0.5 rounded-sm opacity-60 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <X className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            add(draft)
          }}
        >
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="JAVA_HOME"
            aria-label={t('bashEnvironmentAddLabel')}
            className="h-8 font-mono text-xs"
          />
          <Button type="submit" variant="outline" size="sm" disabled={!draft.trim()}>
            {t('bashEnvironmentAdd')}
          </Button>
        </form>
      </div>

      {view.suggestions.length > 0 && (
        <div className="grid gap-1.5">
          <p className="text-xs text-muted-foreground">{t('bashEnvironmentSuggested')}</p>
          <div className="flex flex-wrap gap-1.5">
            {view.suggestions.map((name) => (
              <Button
                key={name}
                variant="outline"
                size="sm"
                className="h-6 gap-1 rounded-full border-dashed px-2 font-mono text-xs font-medium"
                onClick={() => add(name)}
              >
                <Plus className="size-3" />
                {name}
              </Button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}

export function BashEnvironment() {
  const { t } = useTranslation('settings')
  const [view, setView] = useState<BashEnvironmentView | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    try {
      setView(await invoke<BashEnvironmentView>('get_bash_environment'))
    } catch (error) {
      logger.error('[BashEnvironment] get_bash_environment failed:', error)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const savePassthrough = async (passthrough: string[]) => {
    try {
      setView(await invoke<BashEnvironmentView>('set_bash_environment', { passthrough }))
    } catch (error) {
      logger.error('[BashEnvironment] set_bash_environment failed:', error)
      toast.error(t('bashEnvironmentSaveFailed'))
    }
  }

  const saveOptions = async (patch: Partial<EnvOptions>) => {
    if (!view) return
    const options: EnvOptions = {
      mode: view.mode,
      skipStartupFiles: view.skipStartupFiles,
      vsDevShell: view.vsDevShell,
      ...patch,
    }
    try {
      setView(await invoke<BashEnvironmentView>('set_bash_environment_options', { ...options }))
    } catch (error) {
      logger.error('[BashEnvironment] set_bash_environment_options failed:', error)
      toast.error(t('bashEnvironmentSaveFailed'))
    }
  }

  const refresh = async () => {
    setRefreshing(true)
    try {
      setView(await invoke<BashEnvironmentView>('refresh_bash_environment'))
    } catch (error) {
      logger.error('[BashEnvironment] refresh_bash_environment failed:', error)
      toast.error(t('shellEnvRefreshFailed'))
    } finally {
      setRefreshing(false)
    }
  }

  if (!view) return null
  const strict = view.mode === 'strict'

  // On Windows the bash tool runs PowerShell (ADR 11).
  return (
    <SettingsCard
      icon={SquareTerminal}
      title={IS_WINDOWS ? t('powershellEnvironment') : t('bashEnvironment')}
      description={strict ? t('bashEnvironmentDescription') : t('shellEnvInheritedDescription')}
    >
      {!strict && (
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <CaptureLine capture={view.capture} />
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1 text-xs"
              disabled={refreshing}
              onClick={() => void refresh()}
            >
              <RefreshCw className={refreshing ? 'size-3 animate-spin' : 'size-3'} />
              {t('shellEnvRefresh')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground" data-testid="shell-env-passed">
            {t('shellEnvPassed', { count: view.passedCount })}
          </p>
          {view.masked.length > 0 && (
            <div className="grid gap-1.5">
              <p className="text-xs text-muted-foreground">{t('shellEnvMasked')}</p>
              <NameBadges names={view.masked} />
            </div>
          )}
          {view.withheld.length > 0 && (
            <div className="grid gap-1.5">
              <p className="text-xs text-muted-foreground">{t('shellEnvWithheld')}</p>
              <NameBadges names={view.withheld} />
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t('shellEnvMaskingNote')}</p>
        </div>
      )}

      {!strict && (
        <div className="grid gap-3">
          <ToggleRow
            id="shell-env-startup-files"
            label={t('shellEnvStartupFiles')}
            description={
              IS_WINDOWS
                ? t('shellEnvStartupFilesDescriptionWindows')
                : t('shellEnvStartupFilesDescription')
            }
            checked={!view.skipStartupFiles}
            onCheckedChange={(checked) => void saveOptions({ skipStartupFiles: !checked })}
          />
          {IS_WINDOWS && (
            <ToggleRow
              id="shell-env-vs-dev"
              label={t('shellEnvVsDevShell')}
              description={t('shellEnvVsDevShellDescription')}
              checked={view.vsDevShell}
              onCheckedChange={(checked) => void saveOptions({ vsDevShell: checked })}
            />
          )}
        </div>
      )}

      <ToggleRow
        id="shell-env-strict"
        label={t('shellEnvStrict')}
        description={t('shellEnvStrictDescription')}
        checked={strict}
        onCheckedChange={(checked) => void saveOptions({ mode: checked ? 'strict' : 'inherited' })}
      />

      {strict && <StrictPassthrough view={view} save={savePassthrough} />}
    </SettingsCard>
  )
}
