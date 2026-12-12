import { describe, it, expect } from 'vitest'
import { formatDuration } from '../tool-output-renderers'

describe('formatDuration', () => {
  it('formats measured durations', () => {
    expect(formatDuration(350)).toBe('350ms')
    expect(formatDuration(6293)).toBe('6.3s')
  })

  it('shows nothing for a missing or 0 (unmeasured) duration', () => {
    expect(formatDuration(undefined)).toBeNull()
    expect(formatDuration(null)).toBeNull()
    expect(formatDuration(0)).toBeNull()
  })
})
