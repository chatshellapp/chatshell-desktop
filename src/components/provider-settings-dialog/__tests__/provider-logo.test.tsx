import { describe, it, expect } from 'vitest'
import { getProviderLogo, PROVIDER_LOGO_FILES } from '../provider-logo'
import { BUILTIN_PROVIDER_TEMPLATES, PROVIDER_TRAITS } from '@/types/generated/providerCatalog'

describe('getProviderLogo', () => {
  it('has a logo for every built-in provider', () => {
    const missing = BUILTIN_PROVIDER_TEMPLATES.map((p) => p.id).filter(
      (id) => getProviderLogo(id) === undefined
    )
    expect(missing).toEqual([])
  })

  it('maps providers that share a brand to the same logo', () => {
    expect(getProviderLogo('chatgpt')).toBe(getProviderLogo('openai'))
    expect(getProviderLogo('opencode_go')).toBe(getProviderLogo('opencode'))
    expect(getProviderLogo('zai_coding')).toBe(getProviderLogo('zai'))
    expect(getProviderLogo('copilot')).not.toBe(getProviderLogo('github_models'))
  })

  it('bundles every icon the shared core names', () => {
    const missing = Object.entries(PROVIDER_TRAITS)
      .filter(([, traits]) => traits.logo !== null && !(traits.logo in PROVIDER_LOGO_FILES))
      .map(([id]) => id)
    expect(missing).toEqual([])
  })

  it('shows a letter for providers without a brand icon', () => {
    expect(getProviderLogo('custom_openai')).toBeUndefined()
    expect(getProviderLogo('hunyuan')).toBeUndefined()
  })

  it('returns undefined for unknown provider types', () => {
    expect(getProviderLogo('not-a-provider')).toBeUndefined()
  })
})
