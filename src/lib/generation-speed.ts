// Generation speed of a reply: output tokens per second over the time its
// model calls spent generating, and time to first token. The core measures
// and saves it (`Message.generation`); this module formats it.

import type { GenerationSpeed } from '@/types/generated/GenerationSpeed'

/** Output tokens per second, or `undefined` when nothing was timed. */
export function tokensPerSecond(speed: GenerationSpeed): number | undefined {
  if (speed.output_tokens <= 0 || speed.generation_ms <= 0) return undefined
  return (speed.output_tokens * 1000) / speed.generation_ms
}

/** "42.3" below 100, "128" from there; locale digits. */
export function formatRate(rate: number, locale?: string): string {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: rate < 100 ? 1 : 0,
    minimumFractionDigits: rate < 100 ? 1 : 0,
  }).format(rate)
}

/** "850 ms" below a second, else "1.2 s". */
export function formatLatency(ms: number, locale?: string): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(ms / 1000)} s`
}
