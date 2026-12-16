import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { openUrl } from '@tauri-apps/plugin-opener'
import i18n from '@/lib/i18n'
import { ProviderSignIn } from '../provider-sign-in'

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

const mockedInvoke = vi.mocked(invoke)
const mockedListen = vi.mocked(listen)

type PromptHandler = (event: { payload: unknown }) => void

beforeAll(async () => {
  await i18n.changeLanguage('en')
})

beforeEach(() => {
  mockedInvoke.mockReset()
  mockedListen.mockReset()
  vi.mocked(openUrl).mockReset()
})

describe('ProviderSignIn', () => {
  it('opens the prompted page, shows the code, and reports the sign-in', async () => {
    let onPrompt: PromptHandler | undefined
    mockedListen.mockImplementation((async (_event: string, handler: PromptHandler) => {
      onPrompt = handler
      return () => {}
    }) as never)
    let finishSignIn: () => void = () => {}
    mockedInvoke.mockImplementation((async (cmd: string) => {
      if (cmd === 'provider_sign_in_status') return false
      if (cmd === 'sign_in_provider') return new Promise<void>((done) => (finishSignIn = done))
      return null
    }) as never)
    const onSignedInChange = vi.fn()

    render(
      <ProviderSignIn
        providerType="copilot"
        providerName="GitHub Copilot"
        onSignedInChange={onSignedInChange}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Sign in to GitHub Copilot' }))
    await waitFor(() => expect(onPrompt).toBeDefined())
    onPrompt!({
      payload: {
        provider_type: 'copilot',
        url: 'https://github.com/login/device',
        user_code: 'ABCD-1234',
      },
    })

    expect(await screen.findByText('ABCD-1234')).toBeInTheDocument()
    expect(openUrl).toHaveBeenCalledWith('https://github.com/login/device')
    expect(mockedInvoke).toHaveBeenCalledWith('sign_in_provider', { providerType: 'copilot' })

    finishSignIn()
    expect(await screen.findByText('Signed in to GitHub Copilot')).toBeInTheDocument()
    expect(onSignedInChange).toHaveBeenLastCalledWith(true)
  })

  it('signs out of a stored sign-in', async () => {
    mockedInvoke.mockImplementation((async (cmd: string) =>
      cmd === 'provider_sign_in_status' ? true : null) as never)
    const onSignedInChange = vi.fn()

    render(
      <ProviderSignIn
        providerType="chatgpt"
        providerName="ChatGPT"
        onSignedInChange={onSignedInChange}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))

    expect(await screen.findByRole('button', { name: 'Sign in to ChatGPT' })).toBeInTheDocument()
    expect(mockedInvoke).toHaveBeenCalledWith('sign_out_provider', { providerType: 'chatgpt' })
    expect(onSignedInChange).toHaveBeenLastCalledWith(false)
  })
})
