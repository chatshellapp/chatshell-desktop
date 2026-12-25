import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SavedRules } from '../saved-rules'
import type { SavedRule } from '@/stores/permissionStore'

const invoke = vi.fn()

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}))

const toastError = vi.fn()
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: (...args: unknown[]) => toastError(...args) },
}))

const ghRule: SavedRule = { id: 'r1', kind: 'network', prefix: ['gh'], createdAt: 1 }

function lastForm(): HTMLElement {
  const forms = screen.getAllByTestId('saved-rule-form')
  return forms[forms.length - 1]
}

function commandInput(form: HTMLElement): HTMLInputElement {
  const input = form.querySelector<HTMLInputElement>('input[aria-label="Command"]')
  if (!input) throw new Error('no command input')
  return input
}

describe('SavedRules', () => {
  let rules: SavedRule[]

  beforeEach(() => {
    invoke.mockReset()
    toastError.mockReset()
    rules = [ghRule]
    invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      switch (command) {
        case 'list_cli_rules':
          return rules
        case 'add_cli_rules': {
          const added = (args?.rules as SavedRule[]).map((rule, i) => ({
            ...rule,
            id: `new-${i}`,
          }))
          rules = [...rules, ...added]
          return added
        }
        case 'update_cli_rule': {
          const rule = args?.rule as SavedRule
          rules = rules.map((r) => (r.id === rule.id ? rule : r))
          return rule
        }
        case 'remove_cli_rule':
          rules = rules.filter((r) => r.id !== args?.id)
          return true
      }
      return null
    })
  })

  it('lists saved rules with a real plural count', async () => {
    render(<SavedRules />)
    expect(await screen.findByText('gh may use the network')).toBeInTheDocument()
    expect(screen.getByTestId('saved-rules-count')).toHaveTextContent('1 rule')
  })

  it('adds a deny rule from the form', async () => {
    render(<SavedRules />)
    await screen.findByText('gh may use the network')
    fireEvent.click(screen.getByRole('radio', { name: 'Deny' }))
    fireEvent.change(commandInput(lastForm()), { target: { value: 'git  push --force' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }))
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('add_cli_rules', {
        rules: [
          {
            id: '',
            kind: 'deny',
            prefix: ['git', 'push', '--force'],
            host: null,
            path: null,
            createdAt: 0,
          },
        ],
      })
    )
    expect(await screen.findByText('Never run git push --force')).toBeInTheDocument()
    expect(screen.getByTestId('saved-rules-count')).toHaveTextContent('2 rules')
  })

  it('edits and removes a rule', async () => {
    render(<SavedRules />)
    await screen.findByText('gh may use the network')
    fireEvent.click(screen.getByRole('button', { name: 'Edit rule: gh may use the network' }))
    fireEvent.change(commandInput(screen.getAllByTestId('saved-rule-form')[0]), {
      target: { value: 'gh api' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('gh api may use the network')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove rule: gh api may use the network' }))
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('remove_cli_rule', { id: 'r1' }))
    expect(await screen.findByText('0 rules')).toBeInTheDocument()
  })

  it('shows the backend validation error', async () => {
    render(<SavedRules />)
    await screen.findByText('gh may use the network')
    invoke.mockImplementationOnce(async () => {
      throw 'bash alone is too broad to save as a rule'
    })
    fireEvent.change(commandInput(lastForm()), { target: { value: 'bash' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }))
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(expect.stringContaining('too broad'))
    )
  })
})
