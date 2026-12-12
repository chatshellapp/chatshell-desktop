import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import '@/lib/i18n'
import { ScrollToBottomButton } from '../scroll-to-bottom-button'

function renderButton(props: { isRunning: boolean; isProgressInView?: boolean }) {
  return render(
    <ScrollToBottomButton
      isVisible
      hasBadge={false}
      inputAreaHeight={100}
      buttonLeft="50%"
      onScrollToBottom={vi.fn()}
      {...props}
    />
  )
}

describe('ScrollToBottomButton', () => {
  it('has no ring when no reply is generating', () => {
    renderButton({ isRunning: false })
    expect(screen.queryByTestId('jump-ring')).not.toBeInTheDocument()
  })

  it('shows the ring while the header spinner is out of view', () => {
    renderButton({ isRunning: true, isProgressInView: false })
    expect(screen.getByTestId('jump-ring')).toHaveClass('opacity-100')
  })

  it('fades the ring out while the header spinner is in view, keeping it mounted', () => {
    const { rerender } = renderButton({ isRunning: true, isProgressInView: false })
    const ring = screen.getByTestId('jump-ring')
    rerender(
      <ScrollToBottomButton
        isVisible
        isRunning
        isProgressInView
        hasBadge={false}
        inputAreaHeight={100}
        buttonLeft="50%"
        onScrollToBottom={vi.fn()}
      />
    )
    expect(screen.getByTestId('jump-ring')).toBe(ring)
    expect(ring).toHaveClass('opacity-0')
  })
})
