import { describe, it, expect, afterEach, vi } from 'vitest'
import { render } from '@testing-library/react'
import { ProcessRing } from '../ProcessRing'

function mockReducedMotion(reduced: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: reduced, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  )
}

describe('ProcessRing', () => {
  afterEach(() => vi.unstubAllGlobals())

  it("cycles the arc and track colors on the morph spinner's timing while turning", () => {
    mockReducedMotion(false)
    const { container } = render(<ProcessRing />)
    const colors = container.querySelectorAll('animate[attributeName="stroke"]')
    expect(colors).toHaveLength(2)
    for (const animation of colors) {
      expect(animation.getAttribute('values')).toBe('#00E5FF;#FF4081;#E040FB;#00E5FF')
      expect(animation.getAttribute('dur')).toBe('3.6s')
      expect(animation.getAttribute('calcMode')).toBe('spline')
    }
    expect(container.querySelector('animateTransform')).not.toBeNull()
  })

  it('joins a shared, clock-based cycle instead of restarting at cyan on mount', () => {
    mockReducedMotion(false)
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000_000_900) // 900ms into a 3.6s cycle
    const { container } = render(<ProcessRing />)
    const color = container.querySelector('animate[attributeName="stroke"]')!
    expect(color.getAttribute('begin')).toBe(`-${((1_000_000_000_900 % 3600) / 1000).toFixed(3)}s`)
    vi.restoreAllMocks()
  })

  it('stays still under reduced motion', () => {
    mockReducedMotion(true)
    const { container } = render(<ProcessRing />)
    expect(container.querySelector('animate')).toBeNull()
    expect(container.querySelector('animateTransform')).toBeNull()
  })
})
