import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import i18n from '@/lib/i18n'
import { ChatMessage } from '../chat-message'

void i18n

describe('ChatMessage action row', () => {
  it('shows the actionsEnd content with the buttons on hover, not always', () => {
    render(
      <ChatMessage role="assistant" content="Hello" actionsEnd={<span data-testid="speed" />} />
    )
    const speed = document.querySelector('[data-testid="speed"]')
    const row = speed?.closest('[data-screenshot-exclude]')
    expect(row).toBeTruthy()
    expect(row?.className).toContain('opacity-0')
    expect(row?.className).toContain('group-hover:opacity-100')
    // The buttons share that row.
    expect(row?.querySelectorAll('button').length).toBeGreaterThan(0)
  })
})
