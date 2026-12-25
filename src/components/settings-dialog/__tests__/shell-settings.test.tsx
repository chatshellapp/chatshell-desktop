import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ShellSettings } from '../shell-settings'

const invoke = vi.fn()

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const platform = vi.hoisted(() => ({ IS_WINDOWS: false }))
vi.mock('@/lib/platform', () => platform)

describe('ShellSettings', () => {
  beforeEach(() => {
    invoke.mockReset()
    platform.IS_WINDOWS = false
  })

  it('names the resolved shell, its path and whether it is sandboxed', async () => {
    invoke.mockResolvedValue({
      info: {
        name: 'bash',
        version: '5.2.37',
        path: '/opt/homebrew/bin/bash',
        sandboxed: true,
        notes: [],
      },
      choice: { kind: 'auto' },
    })
    render(<ShellSettings />)
    const info = await screen.findByTestId('shell-info')
    expect(info).toHaveTextContent('bash 5.2.37')
    expect(info).toHaveTextContent('/opt/homebrew/bin/bash')
    expect(info).toHaveTextContent('sandboxed')
    expect(screen.getByRole('combobox', { name: 'Shell to use' })).toHaveTextContent('Automatic')
  })

  it('saves a custom PowerShell path on Windows and shows resolution notes', async () => {
    platform.IS_WINDOWS = true
    const custom = 'D:\\tools\\pwsh.exe'
    invoke.mockImplementation(async (command: string) => {
      if (command === 'get_shell_profile') {
        return {
          info: {
            name: 'Windows PowerShell',
            version: '5.1',
            path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
            sandboxed: true,
            notes: ['The chosen shell was not found; new sessions use Automatic instead.'],
          },
          choice: { kind: 'custom', path: 'D:\\old\\pwsh.exe' },
        }
      }
      return {
        info: { name: 'PowerShell', version: '7.4.6', path: custom, sandboxed: true, notes: [] },
        choice: { kind: 'custom', path: custom },
      }
    })
    render(<ShellSettings />)
    expect(await screen.findByText(/not found; new sessions use Automatic/)).toBeInTheDocument()
    const input = screen.getByRole('textbox', { name: 'Path to pwsh.exe or powershell.exe' })
    fireEvent.change(input, { target: { value: custom } })
    fireEvent.click(screen.getByRole('button', { name: 'Use this shell' }))
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('set_shell_choice', {
        choice: { kind: 'custom', path: custom },
      })
    )
    expect(await screen.findByText('PowerShell 7.4.6')).toBeInTheDocument()
  })
})
