// Layout primitives shared by every Settings section, so all pages read the
// same way: a page header (title, description, actions), bordered groups of
// rows, and rows with the label on the left and the control on the right.

import type { ComponentType, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Ellipsis, ToggleLeft, ToggleRight } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { SETTINGS_SECTIONS, type SettingsSectionId } from './settings-nav'

/** Width shared by selects in the control column, so controls line up. */
export const SETTINGS_CONTROL_WIDTH = 'w-60'

interface SettingsPageProps {
  section: SettingsSectionId
  actions?: ReactNode
  /** Content fills the page edge to edge (LLM Provider has its own panes). */
  bleed?: boolean
  children: ReactNode
}

export function SettingsPage({ section, actions, bleed = false, children }: SettingsPageProps) {
  const { t } = useTranslation('settings')
  const { descriptionKey } = SETTINGS_SECTIONS[section]
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={`settings-page-${section}`}>
      <header className="flex shrink-0 items-start justify-between gap-4 border-b py-4 pr-14 pl-6">
        <div className="grid min-w-0 gap-1">
          <h2 className="text-lg leading-tight font-semibold">{t(section)}</h2>
          <p className="max-w-prose text-sm text-muted-foreground">{t(descriptionKey)}</p>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </header>
      {bleed ? (
        <div className="flex min-h-0 flex-1">{children}</div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="grid gap-6 px-6 py-5">{children}</div>
        </div>
      )}
    </div>
  )
}

interface SettingsGroupProps {
  title?: ReactNode
  description?: ReactNode
  /** Right side of the group heading. */
  action?: ReactNode
  /** Small print under the group. */
  footer?: ReactNode
  className?: string
  children: ReactNode
}

export function SettingsGroup({
  title,
  description,
  action,
  footer,
  className,
  children,
}: SettingsGroupProps) {
  return (
    <section className={cn('grid gap-2', className)}>
      {(title || action) && (
        <div className="flex items-end justify-between gap-4 px-1">
          <div className="grid gap-0.5">
            {title && <h3 className="text-sm font-medium">{title}</h3>}
            {description && <p className="text-xs text-muted-foreground">{description}</p>}
          </div>
          {action}
        </div>
      )}
      <div className="divide-y overflow-hidden rounded-xl border bg-card">{children}</div>
      {footer && <div className="px-1 text-xs text-muted-foreground">{footer}</div>}
    </section>
  )
}

interface SettingsRowProps {
  label: ReactNode
  description?: ReactNode
  /** Links the label to its control for screen readers and click-to-focus. */
  htmlFor?: string
  /** Icon or avatar left of the label. */
  media?: ReactNode
  /** The control: switch, select, button. Sits on the right. */
  control?: ReactNode
  /** Extra content under the label line (errors, inputs, details). */
  children?: ReactNode
  className?: string
  'data-testid'?: string
}

export function SettingsRow({
  label,
  description,
  htmlFor,
  media,
  control,
  children,
  className,
  'data-testid': testId,
}: SettingsRowProps) {
  return (
    <div className={cn('grid gap-3 px-4 py-3.5', className)} data-testid={testId}>
      <div className="flex items-center justify-between gap-6">
        <div className="flex min-w-0 items-start gap-3">
          {media && <div className="mt-0.5 shrink-0">{media}</div>}
          <div className="grid min-w-0 gap-1">
            {htmlFor ? (
              <Label htmlFor={htmlFor} className="leading-5">
                {label}
              </Label>
            ) : (
              <div className="flex min-w-0 items-center gap-2 text-sm leading-5 font-medium">
                {label}
              </div>
            )}
            {description && <div className="text-xs text-muted-foreground">{description}</div>}
          </div>
        </div>
        {control && <div className="flex shrink-0 items-center gap-2">{control}</div>}
      </div>
      {children}
    </div>
  )
}

/** Muted icon for a row's media slot. */
export function SettingsRowIcon({ icon: Icon }: { icon: ComponentType<{ className?: string }> }) {
  return (
    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/60">
      <Icon className="size-4 text-muted-foreground" />
    </div>
  )
}

interface SettingsEmptyProps {
  icon: ComponentType<{ className?: string }>
  title: string
  description: string
  action?: ReactNode
}

export function SettingsEmpty({ icon: Icon, title, description, action }: SettingsEmptyProps) {
  return (
    <Empty className="border border-dashed md:p-10">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon />
        </EmptyMedia>
        <EmptyTitle className="text-base">{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  )
}

/** Placeholder rows while a group's data loads. */
export function SettingsRowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <SettingsGroupSkeletonFrame>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-3 px-4 py-3.5">
          <Skeleton className="size-8 rounded-lg" />
          <div className="grid flex-1 gap-1.5">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-2/3" />
          </div>
          <Skeleton className="h-[1.15rem] w-8 rounded-full" />
        </div>
      ))}
    </SettingsGroupSkeletonFrame>
  )
}

function SettingsGroupSkeletonFrame({ children }: { children: ReactNode }) {
  return (
    <div
      className="divide-y overflow-hidden rounded-xl border bg-card"
      data-testid="settings-skeleton"
    >
      {children}
    </div>
  )
}

/** Icon-only button with a tooltip, the label doubling as its accessible name. */
export function SettingsIconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

interface BulkToggleMenuProps {
  allEnabled: boolean
  allDisabled: boolean
  onSetAll: (enabled: boolean) => void
}

/** "⋯" menu in a page header holding Enable all / Disable all. */
export function BulkToggleMenu({ allEnabled, allDisabled, onSetAll }: BulkToggleMenuProps) {
  const { t } = useTranslation('settings')
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" className="size-8" aria-label={t('moreActions')}>
              <Ellipsis className="size-4" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{t('moreActions')}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={allEnabled} onClick={() => onSetAll(true)}>
          <ToggleRight />
          {t('enableAll')}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={allDisabled} onClick={() => onSetAll(false)}>
          <ToggleLeft />
          {t('disableAll')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
