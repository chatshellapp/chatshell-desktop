import { urlsByFileStem } from '@/lib/asset-names'
import {
  BUILTIN_PROVIDER_TEMPLATES,
  CUSTOM_PROVIDER_TEMPLATE,
  PROVIDER_TRAITS,
} from '@/types/generated/providerCatalog'

/** Bundled provider icon URLs, keyed by file name without extension. */
export const PROVIDER_LOGO_FILES: Record<string, string> = urlsByFileStem(
  import.meta.glob<string>('@/assets/avatars/providers/*.png', {
    eager: true,
    import: 'default',
  })
)

/** Names for stored provider types, from the shared core table. */
const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  ...Object.fromEntries(BUILTIN_PROVIDER_TEMPLATES.map((p) => [p.id, p.name])),
  [CUSTOM_PROVIDER_TEMPLATE.id]: CUSTOM_PROVIDER_TEMPLATE.name,
  custom_openai: 'OpenAI Compatible',
  custom_anthropic: 'Anthropic Compatible',
}

/**
 * Get the logo URL for a provider type; the shared core names the icon.
 * Returns undefined if no logo exists.
 */
export function getProviderLogo(providerType: string): string | undefined {
  const logo = PROVIDER_TRAITS[providerType]?.logo
  return logo ? PROVIDER_LOGO_FILES[logo] : undefined
}

/** Get a human-readable display name for a provider type. */
export function getProviderDisplayName(providerType: string): string {
  return PROVIDER_DISPLAY_NAMES[providerType] ?? providerType
}

interface ProviderLogoProps {
  /** Provider type identifier (e.g. "openai", "anthropic"). Logo is resolved internally. */
  providerType: string
  /** Optional override for the display name used in alt text and letter fallback. */
  name?: string
  className?: string
}

export function ProviderLogo({ providerType, name, className = 'size-4' }: ProviderLogoProps) {
  const logo = getProviderLogo(providerType)
  const displayName = name ?? getProviderDisplayName(providerType)

  if (logo) {
    return <img src={logo} alt={displayName} className={`${className} rounded`} />
  }

  return (
    <span
      className={`${className} inline-flex items-center justify-center rounded bg-muted text-[10px] font-semibold text-muted-foreground`}
    >
      {displayName[0]}
    </span>
  )
}
