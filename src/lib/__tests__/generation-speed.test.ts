import { describe, it, expect } from 'vitest'
import { formatLatency, formatRate, tokensPerSecond } from '../generation-speed'

describe('generation speed', () => {
  it('divides output tokens by generation time', () => {
    expect(tokensPerSecond({ output_tokens: 300, generation_ms: 1500, estimated: false })).toBe(200)
    expect(
      tokensPerSecond({ output_tokens: 0, generation_ms: 1500, estimated: false })
    ).toBeUndefined()
    expect(
      tokensPerSecond({ output_tokens: 10, generation_ms: 0, estimated: false })
    ).toBeUndefined()
  })

  it('formats rates with one decimal below 100', () => {
    expect(formatRate(42.345, 'en')).toBe('42.3')
    expect(formatRate(7, 'en')).toBe('7.0')
    expect(formatRate(128.6, 'en')).toBe('129')
  })

  it('formats latencies in ms below a second, else seconds', () => {
    expect(formatLatency(850, 'en')).toBe('850 ms')
    expect(formatLatency(1234, 'en')).toBe('1.2 s')
    expect(formatLatency(12_000, 'en')).toBe('12 s')
  })
})
