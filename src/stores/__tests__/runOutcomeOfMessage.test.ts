import { describe, expect, it } from 'vitest'

import { runOutcomeOfMessage } from '@/stores/message/types'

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
