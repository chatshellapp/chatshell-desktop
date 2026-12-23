import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BashEnvironment } from '../bash-environment'

const invoke = vi.fn()

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const inheritedView = {
  mode: 'inherited',
  allowlist: ['HOME', 'PATH'],
  passthrough: [],
  suggestions: [],
  passedCount: 42,
  withheld: ['NODE_OPTIONS'],
  masked: ['GH_TOKEN'],
  skipStartupFiles: false,
  vsDevShell: false,
  capture: { state: 'captured', shell: 'zsh', capturedAt: 1_700_000_000, count: 40, error: null },
}

describe('BashEnvironment', () => {
  beforeEach(() => {
    invoke.mockReset()
  })

  it('shows the inherited environment with masked and withheld names', async () => {
    invoke.mockImplementation(async (command: string) =>
      command === 'get_bash_environment' ? inheritedView : null
    )
    render(<BashEnvironment />)
    expect(await screen.findByTestId('shell-env-capture')).toHaveTextContent(
      /zsh startup files .*40 variables/
    )
    expect(screen.getByTestId('shell-env-passed')).toHaveTextContent(
      '42 variables are passed to commands.'
    )
    expect(screen.getByText('GH_TOKEN')).toBeInTheDocument()
    expect(screen.getByText('NODE_OPTIONS')).toBeInTheDocument()
    expect(screen.queryByTestId('bash-env-passthrough')).not.toBeInTheDocument()
  })

  it('switches to the strict environment and shows the passthrough editor', async () => {
    invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === 'get_bash_environment') return inheritedView
      if (command === 'set_bash_environment_options') return { ...inheritedView, ...args }
      return null
    })
    render(<BashEnvironment />)
    fireEvent.click(await screen.findByRole('switch', { name: 'Strict environment' }))
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('set_bash_environment_options', {
        mode: 'strict',
        skipStartupFiles: false,
        vsDevShell: false,
      })
    )
    expect(await screen.findByTestId('bash-env-passthrough')).toBeInTheDocument()
  })

  it('turns off reading shell startup files', async () => {
    invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === 'get_bash_environment') return inheritedView
      if (command === 'set_bash_environment_options') return { ...inheritedView, ...args }
      return null
    })
    render(<BashEnvironment />)
    const toggle = await screen.findByRole('switch', { name: 'Read shell startup files' })
    expect(toggle).toBeChecked()
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('set_bash_environment_options', {
        mode: 'inherited',
        skipStartupFiles: true,
        vsDevShell: false,
      })
    )
  })

  it('refreshes the capture on demand', async () => {
    invoke.mockImplementation(async (command: string) =>
      command === 'refresh_bash_environment' || command === 'get_bash_environment'
        ? inheritedView
        : null
    )
    render(<BashEnvironment />)
    fireEvent.click(await screen.findByRole('button', { name: /refresh/i }))
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('refresh_bash_environment'))
  })
})
