import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunEnding } from '@/types/generated/RunEnding'

const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}))

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn() } }))

const continueReplyWith = vi.fn()
vi.mock('@/lib/continue-reply', () => ({
  continueReplyWith: (...args: unknown[]) => continueReplyWith(...args),
}))

interface FakeConversationState {
  isStreaming: boolean
  waitingSince: number | null
  messages: { id: string; sender_type: string; sender_id: string }[]
  runOutcomes: Record<string, { kind: string }>
}

let conversation: FakeConversationState
vi.mock('@/stores/message', () => ({
  useMessageStore: { getState: () => ({ getConversationState: () => conversation }) },
}))

const model = { id: 'model-1', name: 'Model' }
vi.mock('@/stores/conversation', () => ({
  useConversationStore: {
    getState: () => ({
      currentConversation: { id: 'conv-1' },
      selectedModel: model,
      selectedAssistant: null,
    }),
  },
}))
vi.mock('@/stores/modelStore', () => ({
  useModelStore: { getState: () => ({ getModelById: () => model }) },
}))
vi.mock('@/stores/conversation/selection', () => ({ resolveSelection: vi.fn() }))

const { cancelAutoContinue, considerAutoContinue } = await import('../auto-continue')

const lost: RunEnding = { kind: 'connection_lost' }

function failedReply(id: string): FakeConversationState {
  return {
    isStreaming: false,
    waitingSince: 1000,
    messages: [{ id, sender_type: 'model', sender_id: 'model-1' }],
    runOutcomes: { [id]: { kind: 'failed' } },
  }
}

describe('considerAutoContinue', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    invoke.mockReset()
    continueReplyWith.mockReset()
  })
  afterEach(() => {
    cancelAutoContinue('conv-1')
    vi.useRealTimers()
  })

  it('continues the reply after the delay the core gives', async () => {
    conversation = failedReply('reply-a')
    invoke.mockResolvedValue(1000)
    await considerAutoContinue('conv-1', 'reply-a', lost)

    expect(invoke).toHaveBeenCalledWith('auto_continue_delay', {
      ending: lost,
      networkLostRecently: false,
      attempts: 0,
    })
    await vi.advanceTimersByTimeAsync(999)
    expect(continueReplyWith).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(continueReplyWith).toHaveBeenCalledWith('conv-1', 'reply-a', {
      model,
      assistant: null,
    })
  })

  it('counts its attempts per reply', async () => {
    conversation = failedReply('reply-b')
    invoke.mockResolvedValue(1000)
    await considerAutoContinue('conv-1', 'reply-b', lost)
    await vi.advanceTimersByTimeAsync(1000)
    await considerAutoContinue('conv-1', 'reply-b', lost)

    expect(invoke).toHaveBeenLastCalledWith(
      'auto_continue_delay',
      expect.objectContaining({ attempts: 1 })
    )
  })

  it('waits for the person when the core says not to continue', async () => {
    conversation = failedReply('reply-c')
    invoke.mockResolvedValue(null)
    await considerAutoContinue('conv-1', 'reply-c', { kind: 'error', error: 'HTTP 401' })
    await vi.advanceTimersByTimeAsync(60_000)

    expect(continueReplyWith).not.toHaveBeenCalled()
  })

  it('does nothing when another run started meanwhile', async () => {
    conversation = failedReply('reply-d')
    invoke.mockResolvedValue(1000)
    await considerAutoContinue('conv-1', 'reply-d', lost)
    conversation = { ...conversation, waitingSince: 2000 }
    await vi.advanceTimersByTimeAsync(1000)

    expect(continueReplyWith).not.toHaveBeenCalled()
  })

  it('does nothing once cancelled', async () => {
    conversation = failedReply('reply-e')
    invoke.mockResolvedValue(1000)
    await considerAutoContinue('conv-1', 'reply-e', lost)
    cancelAutoContinue('conv-1')
    await vi.advanceTimersByTimeAsync(1000)

    expect(continueReplyWith).not.toHaveBeenCalled()
  })
})
