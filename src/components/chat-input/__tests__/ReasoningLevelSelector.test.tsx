import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ReasoningLevelSelector } from '../ReasoningLevelSelector'
import { toBackendRequest } from '@/types'
import type { ReasoningLevel } from '@/types'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

const ALL: ReasoningLevel[] = ['off', 'low', 'medium', 'high']

function open() {
  fireEvent.pointerDown(screen.getByRole('button', { name: 'reasoning.title' }), {
    button: 0,
    ctrlKey: false,
  })
}

describe('ReasoningLevelSelector', () => {
  it('is hidden when the model takes no reasoning level', () => {
    const { container } = render(
      <ReasoningLevelSelector levels={[]} value="high" onChange={vi.fn()} />
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the stored level and offers Default plus the model’s levels', () => {
    render(<ReasoningLevelSelector levels={ALL} value="high" onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'reasoning.title' })).toHaveTextContent(
      'reasoning.level.high'
    )
    open()
    const items = screen.getAllByRole('menuitem').map((item) => item.textContent)
    expect(items).toEqual([
      'reasoning.level.defaultreasoning.hint.default',
      'reasoning.level.offreasoning.hint.off',
      'reasoning.level.lowreasoning.hint.low',
      'reasoning.level.mediumreasoning.hint.medium',
      'reasoning.level.highreasoning.hint.high',
    ])
  })

  it('shows a level the current model doesn’t take as Default', () => {
    render(
      <ReasoningLevelSelector levels={['low', 'medium', 'high']} value="off" onChange={vi.fn()} />
    )
    expect(screen.getByRole('button', { name: 'reasoning.title' })).toHaveTextContent(
      'reasoning.level.default'
    )
  })

  it('reports the picked level, and null for Default', () => {
    const onChange = vi.fn()
    render(<ReasoningLevelSelector levels={ALL} value="low" onChange={onChange} />)
    open()
    fireEvent.click(screen.getByText('reasoning.level.off'))
    expect(onChange).toHaveBeenLastCalledWith('off')
    open()
    fireEvent.click(screen.getByText('reasoning.level.default'))
    expect(onChange).toHaveBeenLastCalledWith(null)
  })
})

describe('reasoning level in settings requests', () => {
  it('sends a level, sends null to clear it, and omits it when unchanged', () => {
    expect(toBackendRequest({ reasoningLevel: 'medium' })).toEqual({ reasoning_level: 'medium' })
    expect(toBackendRequest({ reasoningLevel: null })).toEqual({ reasoning_level: null })
    expect(toBackendRequest({ permissionMode: 'ask' })).not.toHaveProperty('reasoning_level')
  })
})
