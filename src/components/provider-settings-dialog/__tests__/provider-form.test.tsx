import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import i18n from '@/lib/i18n'
import { ProviderForm } from '../provider-form'
import { CUSTOM_PROVIDER } from '../constants'
import type { LLMProvider, ModelItem } from '../types'

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

const mockedInvoke = vi.mocked(invoke)

const OPENAI: LLMProvider = { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' }
const AZURE: LLMProvider = { id: 'azure', name: 'Azure OpenAI', baseUrl: '' }

function renderForm(
  overrides: {
    provider?: LLMProvider
    models?: ModelItem[]
    apiKey?: string
    apiBaseUrl?: string
    onAddModels?: () => void
  } = {}
) {
  const provider = overrides.provider ?? OPENAI
  return render(
    <ProviderForm
      apiKey={overrides.apiKey ?? 'sk-test'}
      onApiKeyChange={() => {}}
      showApiKey={false}
      onShowApiKeyChange={() => {}}
      apiBaseUrl={overrides.apiBaseUrl ?? provider.baseUrl}
      onApiBaseUrlChange={() => {}}
      selectedProvider={provider}
      providerName=""
      onProviderNameChange={() => {}}
      apiStyle="chat_completions"
      onApiStyleChange={() => {}}
      compatibilityType="openai"
      onCompatibilityTypeChange={() => {}}
      models={overrides.models ?? []}
      onAddModels={overrides.onAddModels}
    />
  )
}

function clickTest() {
  fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})

beforeEach(() => {
  mockedInvoke.mockReset()
})

describe('ProviderForm test connection', () => {
  it('lists models instead of failing when no model is configured', async () => {
    mockedInvoke.mockResolvedValue([
      { id: 'gpt-a', name: 'A' },
      { id: 'gpt-b', name: 'B' },
    ] as never)
    const onAddModels = vi.fn()
    renderForm({ onAddModels })

    clickTest()

    expect(await screen.findByText(/Connection successful\. 2 models available\./)).toBeTruthy()
    expect(mockedInvoke).toHaveBeenCalledWith('fetch_provider_models', {
      providerType: 'openai',
      apiKey: 'sk-test',
      baseUrl: 'https://api.openai.com/v1',
      apiStyle: null,
    })
    expect(mockedInvoke).not.toHaveBeenCalledWith('check_provider_api', expect.anything())

    fireEvent.click(screen.getByRole('button', { name: 'Add models' }))
    expect(onAddModels).toHaveBeenCalledTimes(1)
  })

  it('reports a listing failure as a failed connection', async () => {
    mockedInvoke.mockRejectedValue('401 Unauthorized')
    renderForm()

    clickTest()

    expect(await screen.findByText('401 Unauthorized')).toBeTruthy()
    expect(screen.getByText('Connection failed')).toBeTruthy()
  })

  it('names a missing field with translated text', async () => {
    renderForm({ provider: CUSTOM_PROVIDER, apiBaseUrl: '' })

    clickTest()

    expect(await screen.findByText('Base URL is required for custom providers.')).toBeTruthy()
    expect(mockedInvoke).not.toHaveBeenCalled()
  })

  it('shows a neutral hint when the provider cannot list models', async () => {
    renderForm({ provider: AZURE, apiBaseUrl: 'https://example.openai.azure.com' })

    clickTest()

    expect(await screen.findByText('Add a model to test this connection.')).toBeTruthy()
    expect(screen.queryByText('Connection failed')).toBeNull()
    expect(screen.getByRole('button', { name: 'Test Connection' })).toBeTruthy()
    expect(mockedInvoke).not.toHaveBeenCalled()
  })

  it('chats with the last model when models are configured', async () => {
    mockedInvoke.mockResolvedValue({ success: true, latency_ms: 12, error: null } as never)
    renderForm({
      models: [
        { modelId: 'gpt-a', displayName: 'A' },
        { modelId: 'gpt-b', displayName: 'B' },
      ] as ModelItem[],
    })

    clickTest()

    expect(await screen.findByText('Connection successful')).toBeTruthy()
    expect(mockedInvoke).toHaveBeenCalledWith(
      'check_provider_api',
      expect.objectContaining({ providerType: 'openai', modelId: 'gpt-b' })
    )
  })
})
