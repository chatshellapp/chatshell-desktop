import { describe, expect, it } from 'vitest'

import { runOutcomeOfEnding, runOutcomeOfMessage } from '@/stores/message/types'

describe('runOutcomeOfMessage', () => {
  it('maps the endings a reply can be continued from', () => {
    expect(runOutcomeOfMessage('interrupted')).toEqual({ kind: 'failed', reason: 'interrupted' })
    expect(runOutcomeOfMessage('output_limited')).toEqual({ kind: 'limited' })
    expect(runOutcomeOfMessage('stopped')).toEqual({ kind: 'stopped' })
  })

  it('shows no footer for a reply still being written or without an ending', () => {
    // `running`: a turn is writing it, here or on another device, or a
    // process the store has not swept yet left it.
    expect(runOutcomeOfMessage('running')).toBeUndefined()
    expect(runOutcomeOfMessage(undefined)).toBeUndefined()
    expect(runOutcomeOfMessage('constructor')).toBeUndefined()
  })
})

describe('runOutcomeOfEnding', () => {
  it('maps the core ending of a live run to a footer outcome', () => {
    expect(runOutcomeOfEnding({ kind: 'stopped' }, 'ignored')).toEqual({ kind: 'stopped' })
    expect(runOutcomeOfEnding({ kind: 'connection_lost' }, 'reset')).toEqual({
      kind: 'failed',
      error: 'reset',
      reason: 'connection',
    })
    expect(runOutcomeOfEnding({ kind: 'output_limit_reached' }, 'cut off')).toEqual({
      kind: 'limited',
      error: 'cut off',
    })
    expect(runOutcomeOfEnding({ kind: 'error', error: 'HTTP 500' }, 'HTTP 500')).toEqual({
      kind: 'failed',
      error: 'HTTP 500',
    })
    expect(runOutcomeOfEnding({ kind: 'interrupted' })).toEqual({
      kind: 'failed',
      reason: 'interrupted',
    })
  })
})
