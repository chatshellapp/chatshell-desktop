import { describe, it, expect } from 'vitest'
import { getProviderLogo } from '../provider-logo'
import { BUILTIN_PROVIDER_TEMPLATES } from '@/types/generated/providerCatalog'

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

  it('returns undefined for unknown provider types', () => {
    expect(getProviderLogo('not-a-provider')).toBeUndefined()
  })
})
