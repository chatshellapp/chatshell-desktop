import type { LLMProvider } from './types'
import {
  BUILTIN_PROVIDER_TEMPLATES,
  CUSTOM_PROVIDER_TEMPLATE,
  PROVIDER_TRAITS,
  type ProviderTraits,
} from '@/types/generated/providerCatalog'

// The provider list and what each provider needs come from the shared Rust
// core table (`chatshell_agent_core::provider_catalog`), the one every
// platform reads. Do not hard-code providers here.

export const CUSTOM_PROVIDER: LLMProvider = {
  id: CUSTOM_PROVIDER_TEMPLATE.id,
  name: CUSTOM_PROVIDER_TEMPLATE.name,
  baseUrl: '',
  isCustom: true,
}

export const BUILTIN_PROVIDERS: LLMProvider[] = BUILTIN_PROVIDER_TEMPLATES.map((template) => ({
  id: template.id,
  name: template.name,
  baseUrl: template.default_base_url,
}))

export const LLM_PROVIDERS: LLMProvider[] = [...BUILTIN_PROVIDERS]

/**
 * The stored provider type a request goes to. The custom sentinel picks the
 * OpenAI- or Anthropic-compatible custom type by its compatibility setting.
 */
export function resolveProviderType(id: string, compatibilityType?: string): string {
  if (id === CUSTOM_PROVIDER.id) {
    return compatibilityType === 'anthropic' ? 'custom_anthropic' : 'custom_openai'
  }
  return id
}

function traitsOf(id: string): ProviderTraits | undefined {
  return PROVIDER_TRAITS[resolveProviderType(id)]
}

/** Whether the provider's model list can be fetched. */
export function isSupportedFetchProvider(id: string): boolean {
  return traitsOf(id)?.supportsModelFetch ?? false
}

/** Whether the provider needs an API key (sign-in and local ones do not). */
export function requiresApiKey(id: string): boolean {
  return traitsOf(id)?.keyRequired ?? true
}

/** Whether the provider is used by signing in (ChatGPT, GitHub Copilot). */
export function requiresSignIn(id: string): boolean {
  return traitsOf(id)?.signIn ?? false
}

/**
 * Whether the form holds the credential the provider needs: a stored sign-in
 * for sign-in providers, an API key for keyed ones, nothing for local ones.
 */
export function hasCredential(providerType: string, apiKey: string, signedIn: boolean): boolean {
  if (requiresSignIn(providerType)) return signedIn
  return !requiresApiKey(providerType) || apiKey.trim().length > 0
}

/** Whether the provider has no default endpoint, so the user must set one. */
export function requiresBaseUrl(id: string): boolean {
  return traitsOf(id)?.baseUrlRequired ?? false
}
