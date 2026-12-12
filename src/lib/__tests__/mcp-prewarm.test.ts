import { describe, it, expect, vi, beforeEach } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { prewarmMcpConnections, resetMcpPrewarmForTests } from '../mcp-prewarm'

describe('prewarmMcpConnections', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(invoke).mockReset()
    vi.mocked(invoke).mockResolvedValue(undefined)
    resetMcpPrewarmForTests()
  })

  it('asks the backend to pre-warm the conversation and assistant servers', () => {
    prewarmMcpConnections('c1', 'a1')
    expect(invoke).toHaveBeenCalledWith('prewarm_mcp_connections', {
      conversationId: 'c1',
      assistantId: 'a1',
    })
  })

  it('does nothing without a conversation or assistant', () => {
    prewarmMcpConnections(null, undefined)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('pre-warms each conversation at most every 30 seconds', () => {
    prewarmMcpConnections('c1', null)
    prewarmMcpConnections('c1', null)
    prewarmMcpConnections('c2', null)
    expect(invoke).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(30_000)
    prewarmMcpConnections('c1', null)
    expect(invoke).toHaveBeenCalledTimes(3)
  })
})
