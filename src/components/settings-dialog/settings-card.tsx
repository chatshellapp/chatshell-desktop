// A self-contained settings card for richer controls than a single row
// (radio lists, chip editors): icon and title on one row with an optional
// action on the right, description and body underneath. Shares the border,
// radius and background of `SettingsGroup` so both read as one system.

import type { ComponentType, ReactNode } from 'react'
import { SettingsRowIcon } from './settings-layout'

interface SettingsCardProps {
  icon: ComponentType<{ className?: string }>
  title: string
  description: string
  action?: ReactNode
  children?: ReactNode
}

export function SettingsCard({ icon, title, description, action, children }: SettingsCardProps) {
  return (
    <section className="grid gap-4 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-6">
        <div className="flex min-w-0 items-start gap-3">
          <SettingsRowIcon icon={icon} />
          <div className="grid gap-1">
            <h3 className="text-sm leading-5 font-medium">{title}</h3>
            <p className="text-xs text-muted-foreground">{description}</p>
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children && <div className="grid gap-4 pl-11">{children}</div>}
    </section>
  )
}
