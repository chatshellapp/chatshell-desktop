import { describe, it, expect, beforeEach } from 'vitest'
import { useProcessTimingStore } from '../processTimingStore'

describe('processTimingStore', () => {
  beforeEach(() => {
    useProcessTimingStore.setState({ live: {}, saved: {} })
  })

  it('sums thinking segments and records the wall time on save', () => {
    const store = useProcessTimingStore.getState()
    store.markThinking('c1', 1_000)
    store.markThinking('c1', 1_500) // still the same segment
    store.pauseThinking('c1', 3_000)
    store.markThinking('c1', 5_000)
    store.adoptLive('c1', 'm1', 0, 6_000)

    const state = useProcessTimingStore.getState()
    expect(state.saved.m1).toEqual({ wallMs: 6_000, thinkingMs: 3_000 })
    expect(state.live.c1).toBeUndefined()
  })

  it('records no duration without a start time', () => {
    useProcessTimingStore.getState().adoptLive('c1', 'm1', null, 6_000)
    expect(useProcessTimingStore.getState().saved.m1).toBeUndefined()
  })

  it('drops the live timing of a run that saved nothing', () => {
    const store = useProcessTimingStore.getState()
    store.markThinking('c1', 1_000)
    store.clearLive('c1')
    expect(useProcessTimingStore.getState().live.c1).toBeUndefined()
  })
})
