import { useTranslation } from 'react-i18next'
import { Check, Lightbulb } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { InputGroupButton } from '@/components/ui/input-group'
import type { ReasoningLevel } from '@/types'

interface ReasoningLevelSelectorProps {
  // Levels the current model takes, least reasoning first; empty hides the button
  levels: ReasoningLevel[]
  // The conversation's level; null = the model and parameter preset decide
  value: ReasoningLevel | null
  onChange: (level: ReasoningLevel | null) => void
  disabled?: boolean
}

type Choice = ReasoningLevel | 'default'

export function ReasoningLevelSelector({
  levels,
  value,
  onChange,
  disabled,
}: ReasoningLevelSelectorProps) {
  const { t } = useTranslation('chat')
  if (levels.length === 0) return null

  // A level the current model doesn't take is not sent, so it shows as Default
  // (it stays stored and applies again on a model that takes it).
  const active: Choice = value !== null && levels.includes(value) ? value : 'default'
  const choices: Choice[] = ['default', ...levels]

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <InputGroupButton
          variant="ghost"
          className="rounded-full h-7 px-2.5 gap-1.5"
          title={t('reasoning.title')}
          aria-label={t('reasoning.title')}
        >
          <Lightbulb className="size-3.5" />
          <span className="text-xs">{t(`reasoning.level.${active}`)}</span>
        </InputGroupButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="min-w-[240px]">
        <DropdownMenuLabel>{t('reasoning.title')}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {choices.map((choice) => (
          <DropdownMenuItem
            key={choice}
            className="gap-2 justify-between"
            onClick={() => onChange(choice === 'default' ? null : choice)}
          >
            <div className="flex flex-col">
              <span>{t(`reasoning.level.${choice}`)}</span>
              <span className="text-xs text-muted-foreground">{t(`reasoning.hint.${choice}`)}</span>
            </div>
            {active === choice && <Check className="size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
