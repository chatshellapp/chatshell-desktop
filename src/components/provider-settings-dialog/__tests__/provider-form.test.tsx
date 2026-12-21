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

interface FormOverrides {
  provider?: LLMProvider
  models?: ModelItem[]
  apiKey?: string
  apiBaseUrl?: string
  onAddModels?: () => void
}

function formElement(overrides: FormOverrides = {}) {
  const provider = overrides.provider ?? OPENAI
  return (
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

function renderForm(overrides: FormOverrides = {}) {
  return render(formElement(overrides))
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

  it('reports a listing failure as a failed connection and offers a retry', async () => {
    mockedInvoke.mockRejectedValue('ProviderResponseError: status 401 Unauthorized')
    renderForm()

    clickTest()

    expect(await screen.findByText('ProviderResponseError: status 401 Unauthorized')).toBeTruthy()
    expect(screen.getByText('Connection failed')).toBeTruthy()

    mockedInvoke.mockResolvedValue([{ id: 'gpt-a', name: 'A' }] as never)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText(/Connection successful\. 1 model available\./)).toBeTruthy()
  })

  it.each([
    'Failed to fetch Custom OpenAI-compatible models: ProviderResponseError: status 404 Not Found',
    'Failed to fetch OpenRouter models: [HTTP 404] not found',
  ])('treats a missing model list as a hint, not a failure: %s', async (error) => {
    mockedInvoke.mockRejectedValue(error)
    renderForm()

    clickTest()

    expect(await screen.findByText(/This endpoint does not list its models \(404\)/)).toBeTruthy()
    expect(screen.queryByText('Connection failed')).toBeNull()
    expect(screen.getByRole('button', { name: 'Test Connection' })).toBeTruthy()
  })

  it('clears the result when the API key changes', async () => {
    mockedInvoke.mockRejectedValue('status 401 Unauthorized')
    const { rerender } = renderForm()

    clickTest()
    expect(await screen.findByText('Connection failed')).toBeTruthy()

    rerender(formElement({ apiKey: 'sk-fixed' }))

    expect(screen.queryByText('Connection failed')).toBeNull()
    expect(screen.getByRole('button', { name: 'Test Connection' })).toBeTruthy()
  })

  it('ignores a result that arrives after the settings changed', async () => {
    let reject: (reason: unknown) => void = () => {}
    mockedInvoke.mockImplementation((() => new Promise((_, fail) => (reject = fail))) as never)
    const { rerender } = renderForm()

    clickTest()
    rerender(formElement({ apiKey: 'sk-fixed' }))
    reject('status 401 Unauthorized')

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByText('Connection failed')).toBeNull()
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

    expect(await screen.findByText('Connection successful (12 ms)')).toBeTruthy()
    expect(mockedInvoke).toHaveBeenCalledWith(
      'check_provider_api',
      expect.objectContaining({ providerType: 'openai', modelId: 'gpt-b' })
    )
  })
})
