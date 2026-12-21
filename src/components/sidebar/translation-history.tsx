import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { History, Search, Square, SquarePen, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Item, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { MorphSpinner } from '@/components/ui/morph-spinner'
import { useSidebar } from '@/components/ui/sidebar'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { cn, formatConversationTimestamp } from '@/lib/utils'
import { startNewTranslation } from '@/lib/new-translation'
import { FilterNoMatches } from './filter-no-matches'
import { AUTO_LANGUAGE, getDisplayName } from '@/lib/translationLanguages'
import {
  filterTranslationHistory,
  useTranslationHistoryStore,
} from '@/stores/translationHistoryStore'
import { useTranslationStore } from '@/stores/translationStore'

function useUiLocale(): string {
  const { i18n } = useTranslation('sidebar')
  return i18n?.language || 'en'
}

/** Running and failed translations, newest first, filtered like history. */
function useVisibleJobs(query: string) {
  const jobs = useTranslationStore((s) => s.jobs)
  return useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return Object.values(jobs)
      .filter(
        (job) =>
          !needle ||
          job.inputText.toLocaleLowerCase().includes(needle) ||
          job.outputText.toLocaleLowerCase().includes(needle)
      )
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  }, [jobs, query])
}

/**
 * Entries filtered by `query`, plus the entry currently shown in the editor:
 * the newest one whose source and translation match the editor exactly.
 */
function useVisibleHistory(query: string) {
  const entries = useTranslationHistoryStore((s) => s.entries)
  const ensureLoaded = useTranslationHistoryStore((s) => s.ensureLoaded)
  const inputText = useTranslationStore((s) => s.inputText)
  const outputText = useTranslationStore((s) => s.outputText)
  const viewingJob = useTranslationStore((s) => s.viewedJobId !== null)

  useEffect(() => {
    ensureLoaded()
  }, [ensureLoaded])

  const visibleEntries = useMemo(() => filterTranslationHistory(entries, query), [entries, query])
  const currentId = useMemo(
    () =>
      viewingJob
        ? null
        : (entries.find((e) => e.source_text === inputText && e.translated_text === outputText)
            ?.id ?? null),
    [entries, inputText, outputText, viewingJob]
  )
  return { entries, visibleEntries, currentId }
}

/**
 * One translation in the list, shaped like a conversation row: the source
 * text, a muted line with the translation, then the direction and time (a
 * spinner while it runs), with the row action floating over the title.
 */
function TranslationRow({
  title,
  description,
  direction,
  status,
  current,
  onSelect,
  action,
}: {
  title: string
  description: React.ReactNode
  direction: string
  status: React.ReactNode
  current: boolean
  onSelect: () => void
  action: { label: string; icon: React.ReactNode; onClick: () => void }
}) {
  return (
    <li className="group/entry relative">
      <Item asChild>
        <button
          type="button"
          onClick={onSelect}
          aria-current={current || undefined}
          className={cn(
            'w-full cursor-pointer text-left hover:bg-accent/50',
            current && 'bg-accent'
          )}
        >
          <ItemContent className="min-w-0">
            <ItemTitle className="line-clamp-2 [overflow-wrap:anywhere]">{title}</ItemTitle>
            <ItemDescription className="line-clamp-1 text-xs [overflow-wrap:anywhere]">
              {description}
            </ItemDescription>
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span className="truncate">{direction}</span>
              <span aria-hidden>·</span>
              <span className="flex shrink-0 items-center">{status}</span>
            </span>
          </ItemContent>
        </button>
      </Item>
      <div className="absolute top-3.5 right-4 rounded-md bg-accent opacity-0 transition-opacity group-focus-within/entry:opacity-100 group-hover/entry:opacity-100">
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7"
          onClick={action.onClick}
          aria-label={action.label}
          title={action.label}
        >
          {action.icon}
        </Button>
      </div>
    </li>
  )
}

/**
 * Running and failed translations, then history; selecting one shows it in
 * the editor, like switching conversations.
 */
export function TranslationHistoryList({
  query = '',
  onSelect,
  className,
}: {
  query?: string
  onSelect?: () => void
  className?: string
}) {
  const { t } = useTranslation('sidebar')
  const uiLocale = useUiLocale()
  const enabled = useTranslationHistoryStore((s) => s.enabled)
  const remove = useTranslationHistoryStore((s) => s.remove)
  const restoreFromHistory = useTranslationStore((s) => s.restoreFromHistory)
  const viewJob = useTranslationStore((s) => s.viewJob)
  const dismissJob = useTranslationStore((s) => s.dismissJob)
  const viewedJobId = useTranslationStore((s) => s.viewedJobId)
  const { entries, visibleEntries, currentId } = useVisibleHistory(query)
  const visibleJobs = useVisibleJobs(query)
  const hasJobs = useTranslationStore((s) => Object.keys(s.jobs).length > 0)

  const languageLabel = (code: string) =>
    code === AUTO_LANGUAGE ? t('autoDetect') : getDisplayName(code, uiLocale)
  const directionLabel = (source: string, target: string) =>
    t('translationDirection', { source: languageLabel(source), target: languageLabel(target) })

  const handleRemove = (id: string) => {
    remove(id).catch(() => toast.error(t('translationHistoryDeleteError')))
  }

  if (entries.length === 0 && !hasJobs) {
    return (
      <div className="p-2">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <History />
            </EmptyMedia>
            <EmptyTitle>
              {enabled ? t('translationHistoryEmptyTitle') : t('translationHistoryOffTitle')}
            </EmptyTitle>
            <EmptyDescription>
              {enabled ? t('translationHistoryEmpty') : t('translationHistoryOff')}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  if (visibleEntries.length === 0 && visibleJobs.length === 0) return <FilterNoMatches />

  return (
    <ul className={cn('space-y-1 p-2', className)} aria-label={t('translationHistory')}>
      {visibleJobs.map((job) => {
        const running = job.status === 'running'
        return (
          <TranslationRow
            key={job.id}
            title={job.inputText}
            description={
              running ? (
                job.outputText || (job.isThinking ? t('chat:thinking') : t('translating'))
              ) : (
                <span className="text-destructive">{job.error}</span>
              )
            }
            direction={directionLabel(job.sourceLanguage, job.targetLanguage)}
            status={
              running ? (
                <MorphSpinner size={14} role="status" aria-label={t('translating')} />
              ) : (
                <span className="text-destructive">{t('translationFailed')}</span>
              )
            }
            current={job.id === viewedJobId}
            onSelect={() => {
              viewJob(job.id)
              onSelect?.()
            }}
            action={
              running
                ? {
                    label: t('stopTranslation'),
                    icon: <Square className="size-4" />,
                    onClick: () => dismissJob(job.id),
                  }
                : {
                    label: t('common:dismiss'),
                    icon: <X className="size-4" />,
                    onClick: () => dismissJob(job.id),
                  }
            }
          />
        )
      })}
      {visibleEntries.map((entry) => (
        <TranslationRow
          key={entry.id}
          title={entry.source_text}
          description={entry.translated_text}
          direction={directionLabel(entry.source_language, entry.target_language)}
          status={formatConversationTimestamp(entry.created_at)}
          current={entry.id === currentId}
          onSelect={() => {
            restoreFromHistory(entry)
            onSelect?.()
          }}
          action={{
            label: t('translationHistoryDelete'),
            icon: <Trash2 className="size-4" />,
            onClick: () => handleRemove(entry.id),
          }}
        />
      ))}
    </ul>
  )
}

/**
 * Starts a blank translation; the one running keeps going in the list. No
 * keyboard shortcut: Cmd/Ctrl+N always opens a new conversation.
 */
export function NewTranslationButton({ onClick }: { onClick?: () => void }) {
  const { t } = useTranslation('sidebar')
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-9 w-full justify-center gap-2"
      onClick={() => {
        startNewTranslation()
        onClick?.()
      }}
    >
      <SquarePen data-icon="inline-start" />
      <span className="truncate">{t('newTranslation')}</span>
    </Button>
  )
}

/**
 * "Clear history" (with confirmation), styled like the action buttons in the
 * other sidebar footers. Saving history is toggled in translation settings.
 */
export function TranslationHistoryClearButton({ className }: { className?: string }) {
  const { t } = useTranslation('sidebar')
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)
  const hasEntries = useTranslationHistoryStore((s) => s.entries.length > 0)
  const clearAll = useTranslationHistoryStore((s) => s.clearAll)

  const handleClear = () => {
    clearAll().catch(() => toast.error(t('translationHistoryDeleteError')))
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className={cn('h-9 w-full justify-center gap-2', className)}
        disabled={!hasEntries}
        onClick={() => setConfirmClearOpen(true)}
      >
        <Trash2 className="size-4" />
        <span className="truncate">{t('translationHistoryClear')}</span>
      </Button>

      <AlertDialog open={confirmClearOpen} onOpenChange={setConfirmClearOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('translationHistoryClearTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('translationHistoryClearDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleClear}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t('translationHistoryClear')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** Switch for whether new translations are saved to history. */
export function TranslationHistorySaveSwitch({ id }: { id?: string }) {
  const { t } = useTranslation('sidebar')
  const enabled = useTranslationHistoryStore((s) => s.enabled)
  const setEnabled = useTranslationHistoryStore((s) => s.setEnabled)
  return (
    <Switch
      id={id}
      checked={enabled}
      onCheckedChange={setEnabled}
      aria-label={t('translationHistorySave')}
    />
  )
}

/**
 * History for narrow windows, where the sidebar list panel is not available.
 * On wide windows history lives in that panel, opened by the sidebar trigger
 * like every other section, so this renders nothing.
 */
export function TranslationHistoryButton() {
  const { isMobile } = useSidebar()
  if (!isMobile) return null
  return <TranslationHistoryPopover />
}

function TranslationHistoryPopover() {
  const { t } = useTranslation('sidebar')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const hasEntries = useTranslationHistoryStore((s) => s.entries.length > 0)
  const hasJobs = useTranslationStore((s) => Object.keys(s.jobs).length > 0)

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) setQuery('')
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('translationHistory')}
          title={t('translationHistory')}
        >
          <History />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-0 p-0">
        <h2 className="border-b px-3 py-2.5 text-sm font-semibold">{t('translationHistory')}</h2>

        {(hasEntries || hasJobs) && (
          <div className="relative border-b px-3 py-2">
            <Search className="pointer-events-none absolute top-1/2 left-5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('translationHistorySearch')}
              aria-label={t('translationHistorySearch')}
              className="h-8 pl-8"
            />
          </div>
        )}

        <TranslationHistoryList
          query={query}
          onSelect={() => handleOpenChange(false)}
          className="max-h-96 overflow-y-auto"
        />

        <div className="border-t p-2">
          <NewTranslationButton onClick={() => handleOpenChange(false)} />
        </div>
      </PopoverContent>
    </Popover>
  )
}
