// A select over a fixed list of string options, each with an optional icon
// and description, sized for the control column of a settings row.

import type { ComponentType, ReactNode } from 'react'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { SETTINGS_CONTROL_WIDTH } from './settings-layout'

export interface SettingsSelectOption<T extends string> {
  value: T
  label: ReactNode
  description?: ReactNode
  icon?: ComponentType<{ className?: string }>
}

interface SettingsSelectProps<T extends string> {
  id?: string
  value: T
  options: SettingsSelectOption<T>[]
  onValueChange: (value: T) => void
  'aria-label'?: string
  className?: string
}

export function SettingsSelect<T extends string>({
  id,
  value,
  options,
  onValueChange,
  'aria-label': ariaLabel,
  className,
}: SettingsSelectProps<T>) {
  return (
    <Select value={value} onValueChange={(next) => onValueChange(next as T)}>
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        className={cn(SETTINGS_CONTROL_WIDTH, className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" className="max-w-sm">
        {options.map(({ value: optionValue, label, description, icon: Icon }) => (
          <SelectItem key={optionValue} value={optionValue} description={description}>
            {Icon && <Icon className="size-4" />}
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
