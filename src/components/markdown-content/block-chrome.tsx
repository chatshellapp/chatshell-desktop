// Shared interaction for rich content blocks in the transcript (tables,
// code, Mermaid diagrams, SVG figures, OpenUI blocks): no title bar or
// frame; icon-only actions float over the block's top-right corner on hover
// (and keyboard focus) without taking vertical space; anything that shows
// more (source, full size) opens in a dialog instead of changing the block
// in place.

import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

/** Relative wrapper that reveals its floating actions on hover. */
export function BlockFrame({
  actions,
  flat = false,
  className,
  children,
  ...rest
}: {
  actions?: ReactNode
  flat?: boolean
  className?: string
  children: ReactNode
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'children'>) {
  return (
    <div className={cn('group/block relative not-prose', !flat && 'my-2', className)} {...rest}>
      {actions && (
        <div
          data-block-actions="true"
          className="absolute right-1 top-1 z-10 flex items-center gap-0.5 rounded-md border border-border bg-background/90 p-0.5 shadow-sm backdrop-blur-sm opacity-0 transition-opacity group-hover/block:opacity-100 focus-within:opacity-100"
        >
          {actions}
        </div>
      )}
      {children}
    </div>
  )
}

/** Icon-only action; the label is its accessible name and tooltip. */
export function BlockAction({
  label,
  onClick,
  pressed,
  children,
}: {
  label: string
  onClick: () => void
  pressed?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:h-3.5 [&_svg]:w-3.5"
    >
      {children}
    </button>
  )
}

/** Copy action that confirms with a check for two seconds. */
export function CopyBlockAction({
  label,
  getText,
}: {
  label: string
  getText: () => string | Promise<string>
}) {
  const { t } = useTranslation('attachments')
  const [copied, setCopied] = useState(false)
  const handleCopy = useCallback(async () => {
    await navigator.clipboard.writeText(await getText())
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }, [getText])
  return (
    <BlockAction label={copied ? t('copied') : label} onClick={handleCopy}>
      {copied ? <Check /> : <Copy />}
    </BlockAction>
  )
}

/** Large dialog for a block's full-size view or its source. */
export function BlockDialog({
  open,
  onOpenChange,
  title,
  toolbar,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** Controls next to the title (zoom, copy). */
  toolbar?: ReactNode
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[88vh] w-[92vw] max-w-none flex-col gap-3 p-4 sm:max-w-[92vw]">
        <div className="flex items-center justify-between gap-2 pr-8">
          <DialogTitle className="truncate text-sm font-medium">{title}</DialogTitle>
          {toolbar && <div className="flex shrink-0 items-center gap-1">{toolbar}</div>}
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      </DialogContent>
    </Dialog>
  )
}
