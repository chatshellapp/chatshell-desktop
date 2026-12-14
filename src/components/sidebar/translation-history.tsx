import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { History, Search, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import type { TranslationHistoryEntry } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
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

  let emptyMessage: string | null = null
  if (entries.length === 0) {
    emptyMessage = enabled ? t('translationHistoryEmpty') : t('translationHistoryOff')
  } else if (visibleEntries.length === 0) {
    emptyMessage = t('common:noResults')
  }

  if (emptyMessage) {
    return <p className="px-4 py-8 text-center text-sm text-muted-foreground">{emptyMessage}</p>
  }

  return (
    <ul className={cn('py-1', className)} aria-label={t('translationHistory')}>
      {visibleEntries.map((entry) => {
        const current = entry.id === currentId
        return (
          <li key={entry.id} className="group/entry relative">
            <button
              type="button"
              onClick={() => handleSelect(entry)}
              disabled={isTranslating}
              aria-current={current || undefined}
              className={cn(
                'flex w-full flex-col gap-1 px-4 py-2 pr-10 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50',
                current && 'bg-accent'
              )}
            >
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="truncate">
                  {t('translationDirection', {
                    source: languageLabel(entry.source_language),
                    target: languageLabel(entry.target_language),
                  })}
                </span>
                <span aria-hidden>·</span>
                <span className="shrink-0">{formatConversationTimestamp(entry.created_at)}</span>
              </span>
              <span className="line-clamp-2 text-sm [overflow-wrap:anywhere]">
                {entry.source_text}
              </span>
              <span className="line-clamp-2 text-sm [overflow-wrap:anywhere] text-muted-foreground">
                {entry.translated_text}
              </span>
            </button>
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute top-1.5 right-1.5 opacity-0 group-focus-within/entry:opacity-100 group-hover/entry:opacity-100"
              onClick={() => handleRemove(entry.id)}
              aria-label={t('translationHistoryDelete')}
              title={t('translationHistoryDelete')}
            >
              <X />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

/** "Save history" switch and "Clear history" (with confirmation). */
export function TranslationHistoryControls({ className }: { className?: string }) {
  const { t } = useTranslation('sidebar')
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)
  const hasEntries = useTranslationHistoryStore((s) => s.entries.length > 0)
  const enabled = useTranslationHistoryStore((s) => s.enabled)
  const setEnabled = useTranslationHistoryStore((s) => s.setEnabled)
  const clearAll = useTranslationHistoryStore((s) => s.clearAll)

  const handleClear = () => {
    clearAll().catch(() => toast.error(t('translationHistoryDeleteError')))
  }

  return (
    <div className={cn('flex items-center justify-between gap-3', className)}>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <Switch
          checked={enabled}
          onCheckedChange={setEnabled}
          aria-label={t('translationHistorySave')}
        />
        {t('translationHistorySave')}
      </label>
      {hasEntries && (
        <Button variant="ghost" size="sm" onClick={() => setConfirmClearOpen(true)}>
          <Trash2 data-icon="inline-start" />
          {t('translationHistoryClear')}
        </Button>
      )}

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
    </div>
  )
}

/**
 * Header button for history. On wide windows history lives in the sidebar
 * list panel and this button shows or hides it; on narrow windows, where that
 * panel is not available, it opens history in a popover instead.
 */
export function TranslationHistoryButton({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation('sidebar')
  const { isMobile, open, toggleSidebar } = useSidebar()

  if (isMobile) return <TranslationHistoryPopover disabled={disabled} />

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggleSidebar}
      aria-label={t('translationHistory')}
      aria-pressed={open}
      title={t('translationHistory')}
      className={cn(open && 'bg-accent')}
    >
      <History />
    </Button>
  )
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

        <TranslationHistoryControls className="border-t py-1.5 pr-2 pl-3" />
      </PopoverContent>
    </Popover>
  )
}
