// The generation speed under a finished reply: "42.3 tok/s · 1.2 s to first
// token", with the token count and generation time in a tooltip. An
// estimated count (the provider reported none) reads "~42.3 tok/s".

import { memo } from 'react'
import { Gauge } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatLatency, formatRate, tokensPerSecond } from '@/lib/generation-speed'
import type { GenerationSpeed } from '@/types/generated/GenerationSpeed'

interface GenerationSpeedLabelProps {
  speed: GenerationSpeed
}

export const GenerationSpeedLabel = memo(function GenerationSpeedLabel({
  speed,
}: GenerationSpeedLabelProps) {
  const { t, i18n } = useTranslation('chat')
  const rate = tokensPerSecond(speed)
  if (rate === undefined) return null

  const locale = i18n.resolvedLanguage
  const rateText = t('generationSpeed.tokensPerSecond', {
    value: `${speed.estimated ? '~' : ''}${formatRate(rate, locale)}`,
  })
  const firstToken =
    speed.first_token_ms === undefined
      ? null
      : t('generationSpeed.firstToken', { value: formatLatency(speed.first_token_ms, locale) })

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-generation-speed
          className="flex items-center gap-1 text-xs tabular-nums text-muted-foreground cursor-default"
        >
          <Gauge className="h-3.5 w-3.5" aria-hidden />
          {rateText}
          {firstToken && (
            <>
              <span aria-hidden>·</span>
              {firstToken}
            </>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <div className="space-y-0.5 text-xs">
          <p>
            {t(
              speed.estimated
                ? 'generationSpeed.outputTokensEstimated'
                : 'generationSpeed.outputTokens',
              { count: speed.output_tokens }
            )}
          </p>
          <p>
            {t('generationSpeed.generationTime', {
              value: formatLatency(speed.generation_ms, locale),
            })}
          </p>
          {speed.estimated && <p>{t('generationSpeed.estimatedNote')}</p>}
        </div>
      </TooltipContent>
    </Tooltip>
  )
})
