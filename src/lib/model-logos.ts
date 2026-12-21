/**
 * Model icons. Which icon a model gets is decided by the shared core's
 * ordered rules (`chatshell_agent_core::model_logo`), exported to
 * `@/types/generated/modelLogos`; this module only runs them and maps the
 * icon names to the bundled files in `src/assets/avatars/models`.
 */

import type { Model } from '@/types'
import { urlsByFileStem } from '@/lib/asset-names'
import { logger } from '@/lib/logger'
import { MODEL_LOGO_RULES } from '@/types/generated/modelLogos'

/** Bundled model icon URLs, keyed by file name without extension. */
export const MODEL_LOGO_FILES: Record<string, string> = urlsByFileStem(
  import.meta.glob<string>('@/assets/avatars/models/*.png', {
    eager: true,
    import: 'default',
  })
)

const COMPILED_RULES: [RegExp, string][] = MODEL_LOGO_RULES.flatMap(([pattern, logo]) => {
  try {
    return [[new RegExp(pattern, 'i'), logo] as [RegExp, string]]
  } catch (error) {
    logger.warn(`Invalid model logo pattern: ${pattern}`, error)
    return []
  }
})

/** The core's icon name for a model id or display name, if a rule matches. */
export function matchModelLogo(modelIdOrName: string): string | undefined {
  if (!modelIdOrName) return undefined
  return COMPILED_RULES.find(([regex]) => regex.test(modelIdOrName))?.[1]
}

/**
 * Get model logo URL by model ID or name.
 * Returns undefined if no rule matches.
 */
export function getModelLogoById(modelId: string): string | undefined {
  const logo = matchModelLogo(modelId)
  return logo ? MODEL_LOGO_FILES[logo] : undefined
}

/**
 * Get model logo from a Model object
 * Tries to match against model.id first, then falls back to model.name
 */
export function getModelLogo(model: Model | undefined | null): string | undefined {
  if (!model) return undefined
  return getModelLogoById(model.model_id) ?? getModelLogoById(model.name)
}

/**
 * Get model logo with fallback character
 * Returns an object indicating whether to use an image or a fallback character
 */
export function getModelAvatarData(model: Model | undefined | null): {
  logo?: string
  fallback: string
} {
  const logo = getModelLogo(model)
  const fallback = model?.name?.charAt(0)?.toUpperCase() || 'M'

  return { logo, fallback }
}
