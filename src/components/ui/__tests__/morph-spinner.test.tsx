import { describe, it, expect, vi, afterEach } from 'vitest'
import { render } from '@testing-library/react'
import '@/lib/i18n'
import { MorphSpinner } from '../morph-spinner'

function mockReducedMotion(reduced: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: reduced, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  )
}

describe('MorphSpinner', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('morphs, cycles its colors and turns', () => {
    mockReducedMotion(false)
    const { container } = render(<MorphSpinner />)
    expect(container.querySelectorAll('animate')).toHaveLength(2)
    expect(container.querySelector('animateTransform')).not.toBeNull()
  })

  it('stands still under reduced motion', () => {
    mockReducedMotion(true)
    const { container } = render(<MorphSpinner />)
    expect(container.querySelector('animate, animateTransform')).toBeNull()
    expect(container.querySelector('[data-reduced-motion]')).not.toBeNull()
  })
})
