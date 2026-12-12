import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { AnimatedCollapse } from '../AnimatedCollapse'

interface FakeAnimation {
  keyframes: Keyframe[]
  onfinish: (() => void) | null
  cancel: () => void
}

describe('AnimatedCollapse', () => {
  let animations: FakeAnimation[]
  const original = HTMLElement.prototype.animate

  beforeEach(() => {
    animations = []
    HTMLElement.prototype.animate = vi.fn(function (this: HTMLElement, keyframes: Keyframe[]) {
      const animation: FakeAnimation = { keyframes, onfinish: null, cancel: vi.fn() }
      animations.push(animation)
      return animation as unknown as Animation
    }) as unknown as typeof HTMLElement.prototype.animate
  })

  afterEach(() => {
    HTMLElement.prototype.animate = original
  })

  it('opens by animating the height from 0 to the measured content height', () => {
    const { rerender } = render(<AnimatedCollapse open={false}>body</AnimatedCollapse>)
    expect(screen.queryByText('body')).toBeNull()

    rerender(<AnimatedCollapse open>body</AnimatedCollapse>)
    expect(screen.getByText('body')).toBeInTheDocument()
    expect(animations).toHaveLength(1)
    expect(animations[0].keyframes[0]).toMatchObject({ height: '0px' })
  })

  it('collapses to 0 height, then unmounts when the animation finishes', () => {
    const { rerender } = render(<AnimatedCollapse open>body</AnimatedCollapse>)
    expect(animations).toHaveLength(0) // initial state does not animate

    rerender(<AnimatedCollapse open={false}>body</AnimatedCollapse>)
    expect(screen.getByText('body')).toBeInTheDocument()
    expect(animations[0].keyframes[1]).toMatchObject({ height: '0px' })
    act(() => animations[0].onfinish?.())
    expect(screen.queryByText('body')).toBeNull()
    // Cancelling the finished collapse would drop its held 0 height and
    // flash the content at full height for a frame before unmounting.
    expect(animations[0].cancel).not.toHaveBeenCalled()
  })

  it('switches instantly without the Web Animations API', () => {
    HTMLElement.prototype.animate = undefined as unknown as typeof HTMLElement.prototype.animate
    const { rerender } = render(<AnimatedCollapse open>body</AnimatedCollapse>)
    rerender(<AnimatedCollapse open={false}>body</AnimatedCollapse>)
    expect(screen.queryByText('body')).toBeNull()
  })
})
