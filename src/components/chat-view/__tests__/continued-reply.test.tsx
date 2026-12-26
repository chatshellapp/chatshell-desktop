import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, act } from '@testing-library/react'
import { MessageList } from '../MessageList'
import { MessageItem } from '../MessageItem'
import type { LiveRun } from '../hooks/useLiveRun'
import { useMessageStore } from '@/stores/message'
import type { DisplayInfo } from '../hooks'

// Record every ChatMessage render (content prop) by wrapping the real one.
const renders: string[] = []
vi.mock('@/components/chat-message', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/chat-message')>()
  return {
    ChatMessage: function RecordingChatMessage(props: {
      content: string
      role: 'user' | 'assistant'
      [key: string]: unknown
    }) {
      renders.push(props.content ?? '')
      return <actual.ChatMessage {...props} />
    },
  }
})

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

const CONV = 'conv-continue'
const DISPLAY: DisplayInfo = { displayName: 'Model', senderType: 'model' }
const getDisplayInfo = () => DISPLAY
const getMessageDisplayInfo = () => DISPLAY
const noop = () => {}
const EMPTY_REFS = { current: null }

function Host() {
  const cs = useMessageStore((s) => s.conversationStates[CONV])
  const messages = cs?.messages ?? []
  return (
    <MessageList
      conversationId={CONV}
      messages={messages}
      lastUserMessage={null}
      showStreamingMessage={!!cs?.isStreaming}
      messageResources={{}}
      urlStatuses={{}}
      failedTurn={null}
      runOutcomes={{}}
      continueTargetId={cs?.continueTargetId ?? null}
      isStreaming={!!cs?.isStreaming}
      isLoadingOlder={false}
      messagesContentRef={EMPTY_REFS}
      getDisplayInfo={getDisplayInfo}
      getMessageDisplayInfo={getMessageDisplayInfo}
      onRetryFailedTurn={noop}
      onDismissFailedTurn={noop}
      onShowPreviousReply={noop}
      onCopy={noop}
      onRevert={noop}
      onDeleteFromHere={noop}
      onRegenerate={noop}
      onFork={noop}
      onExportAll={noop}
      onExportConversation={noop}
      onExportStreamingConversation={noop}
      onExportMessage={noop}
    />
  )
}

describe('a continued reply', () => {
  beforeEach(() => {
    renders.length = 0
    useMessageStore.setState((draft) => {
      delete draft.conversationStates[CONV]
    })
    const store = useMessageStore.getState()
    store.getConversationState(CONV)
    store.addMessage(CONV, {
      id: 'u1',
      conversation_id: CONV,
      sender_type: 'user',
      content: 'Write a story.',
      created_at: '2026-01-01T00:00:00.000Z',
    })
    store.addMessage(CONV, {
      id: 'r1',
      conversation_id: CONV,
      sender_type: 'model',
      content: 'It was the only sound that mattered in the',
      outcome: 'interrupted',
      created_at: '2026-01-01T00:00:01.000Z',
    })
  })

  it('streams into the reply itself, with no second reply below it', async () => {
    const { container } = render(<Host />)
    await act(async () => {
      useMessageStore.setState((draft) => {
        const cs = draft.conversationStates[CONV]
        cs.isStreaming = true
        cs.isWaitingForAI = false
        cs.continueTargetId = 'r1'
      })
    })
    renders.length = 0
    await act(async () => {
      useMessageStore.getState().setStreamingContent(CONV, ' vast night.')
    })

    expect(renders).toContain('It was the only sound that mattered in the vast night.')
    // One live row, and it is the reply's own
    const live = container.querySelectorAll('[data-streaming-message="true"]')
    expect(live).toHaveLength(1)
    expect(live[0].querySelector('[data-message-id="r1"]')).not.toBeNull()
    // The user's message did not re-render for the token
    expect(renders).not.toContain('Write a story.')
  })

  it('goes back to the saved reply once the continuation ends', async () => {
    render(<Host />)
    await act(async () => {
      useMessageStore.setState((draft) => {
        const cs = draft.conversationStates[CONV]
        cs.isStreaming = true
        cs.continueTargetId = 'r1'
        cs.streamingContent = ' vast night.'
      })
    })
    renders.length = 0
    await act(async () => {
      useMessageStore.getState().addMessage(CONV, {
        id: 'r1',
        conversation_id: CONV,
        sender_type: 'model',
        content: 'It was the only sound that mattered in the vast night.',
        created_at: '2026-01-01T00:00:01.000Z',
      })
      useMessageStore.setState((draft) => {
        const cs = draft.conversationStates[CONV]
        cs.isStreaming = false
        cs.streamingContent = ''
        cs.continueTargetId = null
      })
    })
    expect(renders.at(-1)).toBe('It was the only sound that mattered in the vast night.')
  })

  it('moves its text into the process when the continuation calls a tool', () => {
    const live: LiveRun = {
      processSteps: [
        {
          kind: 'tool',
          id: 't1',
          toolCall: {
            id: 't1',
            tool_name: 'web_search',
            tool_input: '{}',
            status: 'success',
            order: 0,
          },
          streaming: false,
        },
      ],
      finalContent: 'Found it.',
      hasToolCalls: true,
      isWritingText: true,
      isStreaming: true,
      isWaitingForAI: false,
      startedAt: undefined,
      preparing: null,
      streamingImages: [],
      citations: [],
    }
    const message = useMessageStore.getState().conversationStates[CONV].messages[1]
    const { container } = render(
      <MessageItem
        message={message}
        prevUserMessage={null}
        live={live}
        messageResources={{}}
        urlStatuses={{}}
        getMessageDisplayInfo={getMessageDisplayInfo}
        onCopy={noop}
        onRevert={noop}
        onDeleteFromHere={noop}
        onRegenerate={noop}
        onFork={noop}
        onExportAll={noop}
        onExportConversation={noop}
        onExportMessage={noop}
      />
    )
    // The answer is the text after the new tool call; the reply's own text
    // went into the process before it, as the merged reply will hold it.
    expect(renders.at(-1)).toBe('Found it.')
    expect(container.textContent).toContain('It was the only sound that mattered in the')
  })
})
