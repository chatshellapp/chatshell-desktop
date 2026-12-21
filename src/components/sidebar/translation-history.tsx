import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { History, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { TranslationHistoryEntry } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Item, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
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

/**
 * Entries filtered by `query`, plus the entry currently shown in the editor:
 * the newest one whose source and translation match the editor exactly.
 */
function useVisibleHistory(query: string) {
  const entries = useTranslationHistoryStore((s) => s.entries)
  const ensureLoaded = useTranslationHistoryStore((s) => s.ensureLoaded)
  const inputText = useTranslationStore((s) => s.inputText)
  const outputText = useTranslationStore((s) => s.outputText)

  useEffect(() => {
    ensureLoaded()
  }, [ensureLoaded])

  const visibleEntries = useMemo(() => filterTranslationHistory(entries, query), [entries, query])
  const currentId = useMemo(
    () =>
      entries.find((e) => e.source_text === inputText && e.translated_text === outputText)?.id ??
      null,
    [entries, inputText, outputText]
  )
  return { entries, visibleEntries, currentId }
}

/** History entries; selecting one loads it back into the editor. */
export function TranslationHistoryList({
  query = '',
  onSelect,
  className,
}: {
  query?: string
  onSelect?: (entry: TranslationHistoryEntry) => void
  className?: string
}) {
  const { t } = useTranslation('sidebar')
  const uiLocale = useUiLocale()
  const enabled = useTranslationHistoryStore((s) => s.enabled)
  const remove = useTranslationHistoryStore((s) => s.remove)
  const restoreFromHistory = useTranslationStore((s) => s.restoreFromHistory)
  const isTranslating = useTranslationStore((s) => s.isTranslating)
  const { entries, visibleEntries, currentId } = useVisibleHistory(query)

  const languageLabel = (code: string) =>
    code === AUTO_LANGUAGE ? t('autoDetect') : getDisplayName(code, uiLocale)

  const handleSelect = (entry: TranslationHistoryEntry) => {
    restoreFromHistory(entry)
    onSelect?.(entry)
  }

  const handleRemove = (id: string) => {
    remove(id).catch(() => toast.error(t('translationHistoryDeleteError')))
  }

  if (entries.length === 0) {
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

  if (visibleEntries.length === 0) return <FilterNoMatches />

  // Same row shape as the conversation list: content line, a muted second
  // line, then the meta line, with the row action floating over the title.
  return (
    <ul className={cn('space-y-1 p-2', className)} aria-label={t('translationHistory')}>
      {visibleEntries.map((entry) => {
        const current = entry.id === currentId
        return (
          <li key={entry.id} className="group/entry relative">
            <Item asChild>
              <button
                type="button"
                onClick={() => handleSelect(entry)}
                disabled={isTranslating}
                aria-current={current || undefined}
                className={cn(
                  'w-full cursor-pointer text-left hover:bg-accent/50 disabled:pointer-events-none disabled:opacity-50',
                  current && 'bg-accent'
                )}
              >
                <ItemContent className="min-w-0">
                  <ItemTitle className="line-clamp-2 [overflow-wrap:anywhere]">
                    {entry.source_text}
                  </ItemTitle>
                  <ItemDescription className="line-clamp-1 text-xs [overflow-wrap:anywhere]">
                    {entry.translated_text}
                  </ItemDescription>
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="truncate">
                      {t('translationDirection', {
                        source: languageLabel(entry.source_language),
                        target: languageLabel(entry.target_language),
                      })}
                    </span>
                    <span aria-hidden>·</span>
                    <span className="shrink-0">
                      {formatConversationTimestamp(entry.created_at)}
                    </span>
                  </span>
                </ItemContent>
              </button>
            </Item>
            <div className="absolute top-3.5 right-4 rounded-md bg-accent opacity-0 transition-opacity group-focus-within/entry:opacity-100 group-hover/entry:opacity-100">
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                onClick={() => handleRemove(entry.id)}
                aria-label={t('translationHistoryDelete')}
                title={t('translationHistoryDelete')}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          </li>
        )
      })}
    </ul>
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
export function TranslationHistoryButton({ disabled }: { disabled: boolean }) {
  const { isMobile } = useSidebar()
  if (!isMobile) return null
  return <TranslationHistoryPopover disabled={disabled} />
}

function TranslationHistoryPopover({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation('sidebar')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const hasEntries = useTranslationHistoryStore((s) => s.entries.length > 0)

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
          disabled={disabled}
          aria-label={t('translationHistory')}
          title={t('translationHistory')}
        >
          <History />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-0 p-0">
        <h2 className="border-b px-3 py-2.5 text-sm font-semibold">{t('translationHistory')}</h2>

        {hasEntries && (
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
          <TranslationHistoryClearButton />
        </div>
      </PopoverContent>
    </Popover>
  )
}
