import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import i18n from '@/lib/i18n'
import { MarkdownContent } from '../index'

void i18n

describe('content block interaction', () => {
  it('shows a code block without a title bar, with floating icon-only actions', () => {
    const { container } = render(<MarkdownContent content={'```ts\nconst a = 1\n```'} />)

    const block = container.querySelector('[data-code-block="ts"]') as HTMLElement
    expect(within(block).queryByText('ts')).toBeNull()
    const actions = block.querySelector('[data-block-actions]') as HTMLElement
    expect(actions).toHaveClass('absolute')
    for (const button of within(actions).getAllByRole('button')) {
      // Icon only: the label is the accessible name, never visible text
      expect(button.textContent).toBe('')
      expect(button).toHaveAttribute('aria-label')
    }
  })

  it('opens the full-size code view in a dialog, leaving the block as is', () => {
    render(<MarkdownContent content={'```ts\nconst a = 1\n```'} />)

    fireEvent.click(screen.getByRole('button', { name: 'Open full screen' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('ts')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Copy code' })).toBeInTheDocument()
  })
})
