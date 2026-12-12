import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { ConversationTitle } from '../conversation-title'

const PLACEHOLDER = 'New conversation'

describe('ConversationTitle', () => {
  afterEach(() => vi.useRealTimers())

  it('types the first real title in over the placeholder, like the sidebar', () => {
    vi.useFakeTimers()
    const { rerender } = render(<ConversationTitle title="" placeholder={PLACEHOLDER} />)
    expect(screen.getByText(PLACEHOLDER)).toBeInTheDocument()

    rerender(<ConversationTitle title="Why the sky is blue" placeholder={PLACEHOLDER} />)
    // Mid-animation: neither the placeholder nor the full title
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(screen.queryByText('Why the sky is blue')).toBeNull()
    expect(screen.queryByText(PLACEHOLDER)).toBeNull()

    act(() => {
      vi.advanceTimersByTime(2_000)
    })
    expect(screen.getByText('Why the sky is blue')).toBeInTheDocument()
  })

  it('applies a rename at once', () => {
    const { rerender } = render(<ConversationTitle title="Old" placeholder={PLACEHOLDER} />)
    rerender(<ConversationTitle title="Renamed" placeholder={PLACEHOLDER} />)
    expect(screen.getByText('Renamed')).toBeInTheDocument()
  })

  it('shows another conversation’s title at once when keyed by conversation', () => {
    const { rerender } = render(
      <ConversationTitle key="draft" title="" placeholder={PLACEHOLDER} />
    )
    rerender(<ConversationTitle key="other" title="Existing chat" placeholder={PLACEHOLDER} />)
    expect(screen.getByText('Existing chat')).toBeInTheDocument()
  })
})
