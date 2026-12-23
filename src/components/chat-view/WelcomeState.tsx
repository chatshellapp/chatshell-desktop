import { useTranslation } from 'react-i18next'
import {
  ArrowDown,
  ArrowRight,
  CalendarDays,
  Lightbulb,
  MonitorCheck,
  Newspaper,
  Plug,
  TrendingUp,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConversationStore } from '@/stores/conversation'
import { EMPTY_DRAFT, useComposerDraftStore } from '@/stores/composerDraftStore'
import { useModelStore } from '@/stores/modelStore'
import { useProviderSettingsStore } from '@/stores/providerSettingsStore'

/**
 * Starter prompts. Each one can be sent as is, shows a built-in capability,
 * and gets its variety from live data (today's news, this week's markets,
 * the date, the machine's state) rather than from asking the model to be
 * random. The mobile apps carry the same set minus `checkup`.
 */
const STARTERS = [
  { id: 'news', icon: Newspaper },
  { id: 'markets', icon: TrendingUp },
  { id: 'onThisDay', icon: CalendarDays },
  { id: 'checkup', icon: MonitorCheck },
  { id: 'tips', icon: Lightbulb },
] as const

interface WelcomeStateProps {
  /** A model or assistant is selected, so the composer can send */
  canChat: boolean
}

/**
 * Body of an empty conversation. When the composer can send, this is only
 * the greeting: the chat view centers the composer under it and shows the
 * starters below (`StarterSuggestions`). Without a usable model the composer
 * is disabled, so the way out is offered here instead.
 */
export function WelcomeState({ canChat }: WelcomeStateProps) {
  const { t } = useTranslation('chat')
  const openProviderSettings = useProviderSettingsStore((state) => state.openProviderSettings)
  const hasModels = useModelStore((state) => state.models.some((m) => !m.is_deleted))

  if (!canChat && hasModels) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-5 px-4 py-12 text-center">
        <div className="space-y-2">
          <h2 className="text-xl font-semibold tracking-tight">{t('welcome.pickModelTitle')}</h2>
          <p className="max-w-md text-sm text-muted-foreground">{t('welcome.pickModelBody')}</p>
        </div>
        <ArrowDown className="size-5 text-muted-foreground" />
      </div>
    )
  }

  if (!canChat) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-5 px-4 py-12 text-center">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-muted">
          <Plug className="size-6 text-muted-foreground" />
        </div>
        <div className="space-y-2">
          <h2 className="text-xl font-semibold tracking-tight">{t('welcome.noModelTitle')}</h2>
          <p className="max-w-md text-sm text-muted-foreground">{t('welcome.noModelBody')}</p>
        </div>
        <Button onClick={() => openProviderSettings()}>
          {t('welcome.connectModel')}
          <ArrowRight />
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-end px-4 pb-6">
      <h2 className="text-center text-2xl font-semibold tracking-tight">{t('welcome.title')}</h2>
    </div>
  )
}

interface StarterSuggestionsProps {
  /** Draft key of the composer the starters fill (the conversation id) */
  draftKey: string
}

/**
 * Starter chips under the centered composer. A chip prefills the composer
 * instead of sending, so the user reads the prompt first. The chips step
 * aside once the draft holds anything, so they never replace what the user
 * typed or attached.
 */
export function StarterSuggestions({ draftKey }: StarterSuggestionsProps) {
  const { t } = useTranslation('chat')
  const setPendingInput = useConversationStore((state) => state.setPendingInput)
  const draftIsEmpty = useComposerDraftStore((state) => {
    const draft = state.drafts[draftKey] ?? EMPTY_DRAFT
    return draft.text.trim() === '' && draft.attachments.length === 0
  })

  return (
    <div
      className="flex flex-wrap justify-center gap-2 transition-opacity duration-150 data-[hidden=true]:pointer-events-none data-[hidden=true]:opacity-0"
      data-hidden={!draftIsEmpty}
      aria-hidden={!draftIsEmpty}
      aria-label={t('welcome.startersLabel')}
      role="group"
    >
      {STARTERS.map(({ id, icon: Icon }) => (
        <button
          key={id}
          type="button"
          data-starter={id}
          tabIndex={draftIsEmpty ? 0 : -1}
          title={t(`welcome.starters.${id}.prompt`)}
          onClick={() => setPendingInput(t(`welcome.starters.${id}.prompt`))}
          className="inline-flex h-9 items-center gap-2 rounded-full border bg-background px-3.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Icon className="size-4" />
          {t(`welcome.starters.${id}.title`)}
        </button>
      ))}
    </div>
  )
}
