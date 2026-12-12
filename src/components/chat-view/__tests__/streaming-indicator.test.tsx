import { describe, it, expect, beforeEach } from 'vitest'
import { act, render } from '@testing-library/react'
import '@/lib/i18n'
import { StreamingMessage } from '../StreamingMessage'
import { useMessageStore } from '@/stores/message'
import type { StreamingToolCall } from '@/stores/message/types'
import type { DisplayInfo } from '../hooks'

const CONV = 'conv-indicator'
const DISPLAY: DisplayInfo = { displayName: 'Model', senderType: 'model' }
const noop = () => {}

function setStream(patch: {
  isWaitingForAI?: boolean
  streamingContent?: string
  streamingReasoningContent?: string
  streamingToolCalls?: Record<string, StreamingToolCall>
}) {
  useMessageStore.getState().getConversationState(CONV)
  useMessageStore.setState((draft) => {
    Object.assign(draft.conversationStates[CONV], {
      isStreaming: true,
      isWaitingForAI: false,
      streamingContent: '',
      streamingReasoningContent: '',
      streamingToolCalls: {},
      ...patch,
    })
  })
}

function renderStreaming() {
  return render(
    <StreamingMessage
      conversationId={CONV}
      lastUserMessage={null}
      messageResources={{}}
      urlStatuses={{}}
      getDisplayInfo={() => DISPLAY}
      onCopy={noop}
      onExportAll={noop}
      onExportConversation={noop}
      onExportMessage={noop}
    />
  )
}

const indicator = () => document.querySelector('[data-streaming-indicator]')

function tool(status: StreamingToolCall['status']): Record<string, StreamingToolCall> {
  return {
    t1: {
      id: 't1',
      tool_name: 'bash',
      tool_input: '{"command":"ls"}',
      status,
      order: 0,
      contentBefore: 'Let me look.',
      reasoningBefore: '',
    },
  }
}

describe('StreamingMessage bottom spinner', () => {
  beforeEach(() => {
    useMessageStore.setState({ conversationStates: {} })
  })

  it('is absent before the first event (the header spinner stands alone)', () => {
    setStream({ isWaitingForAI: true })
    renderStreaming()
    expect(indicator()).toBeNull()
  })

  it('is hidden, keeping its space, while the model thinks', () => {
    setStream({ streamingReasoningContent: 'Considering the question' })
    renderStreaming()
    expect(indicator()).toHaveAttribute('data-streaming-indicator', 'hidden')
    expect(indicator()).toHaveClass('invisible')
  })

  it('shows while the model writes text', () => {
    setStream({
      streamingReasoningContent: 'Considering the question',
      streamingContent: 'The answer is',
    })
    renderStreaming()
    expect(indicator()).toHaveAttribute('data-streaming-indicator', 'visible')
    expect(indicator()).not.toHaveClass('invisible')
  })

  it('is hidden while a tool call is pending or running, and shows again after', () => {
    setStream({ streamingContent: 'Let me look.', streamingToolCalls: tool('pending') })
    const { rerender } = renderStreaming()
    expect(indicator()).toHaveAttribute('data-streaming-indicator', 'hidden')

    setStream({ streamingContent: 'Let me look.', streamingToolCalls: tool('running') })
    rerender(
      <StreamingMessage
        conversationId={CONV}
        lastUserMessage={null}
        messageResources={{}}
        urlStatuses={{}}
        getDisplayInfo={() => DISPLAY}
        onCopy={noop}
        onExportAll={noop}
        onExportConversation={noop}
        onExportMessage={noop}
      />
    )
    expect(indicator()).toHaveAttribute('data-streaming-indicator', 'hidden')

    act(() => {
      setStream({
        streamingContent: 'Let me look. Found it:',
        streamingToolCalls: tool('success'),
      })
    })
    expect(indicator()).toHaveAttribute('data-streaming-indicator', 'visible')
  })
})
