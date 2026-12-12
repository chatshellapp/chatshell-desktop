import type { ImmerSet, StoreGet, MessageStoreStreamingActions } from './types'
import type { PreparingStep } from '@/hooks/chat-events/types'
import {
  THROTTLE_MS,
  pendingChunks,
  updateScheduled,
  updateTimeoutIds,
  pendingReasoningChunks,
  reasoningUpdateScheduled,
  reasoningUpdateTimeoutIds,
  cleanupThrottleState,
} from './throttle'

/** The first response event ends the pre-token wait; the turn's running
 * time counts from then (`respondingSince`). */
function endWait(convState: {
  isWaitingForAI: boolean
  respondingSince: number | null
  preparing: unknown
}) {
  convState.respondingSince ??= Date.now()
  convState.preparing = null
  convState.isWaitingForAI = false
}

export const createStreamingActions = (
  set: ImmerSet,
  get: StoreGet
): MessageStoreStreamingActions => ({
  setStreamingContent: (conversationId: string, content: string) => {
    get().getConversationState(conversationId) // Ensure state exists
    if (content === '') {
      cleanupThrottleState(conversationId)
    }
    set((draft) => {
      const convState = draft.conversationStates[conversationId]
      if (convState) {
        convState.streamingContent = content
        if (content === '') {
          convState.streamingReasoningContent = ''
          convState.streamingImages = []
        }
      }
    })
  },

  setIsStreaming: (conversationId: string, isStreaming: boolean) => {
    get().getConversationState(conversationId) // Ensure state exists
    if (!isStreaming) {
      cleanupThrottleState(conversationId)
    }
    set((draft) => {
      const convState = draft.conversationStates[conversationId]
      if (convState) {
        convState.isStreaming = isStreaming
        if (!isStreaming) {
          convState.isReasoningActive = false
          convState.streamingReasoningContent = ''
          convState.streamingImages = []
        }
      }
    })
  },

  appendStreamingChunk: (conversationId: string, chunk: string) => {
    const convState = get().getConversationState(conversationId)
    if (!convState.isStreaming) return

    if (!pendingChunks.has(conversationId)) {
      pendingChunks.set(conversationId, [])
    }
    if (!updateScheduled.has(conversationId)) {
      updateScheduled.set(conversationId, false)
    }

    pendingChunks.get(conversationId)!.push(chunk)

    if (!updateScheduled.get(conversationId)) {
      updateScheduled.set(conversationId, true)

      // Clear any existing timeout to prevent leaks
      const existingTimeout = updateTimeoutIds.get(conversationId)
      if (existingTimeout !== undefined) {
        clearTimeout(existingTimeout)
      }

      // Use setTimeout for consistent throttling
      const timeoutId = setTimeout(() => {
        get().getConversationState(conversationId) // Ensure state exists
        const chunks = pendingChunks.get(conversationId) || []
        const allChunks = chunks.join('')
        pendingChunks.set(conversationId, [])
        updateScheduled.set(conversationId, false)
        updateTimeoutIds.delete(conversationId)

        set((draft) => {
          const convState = draft.conversationStates[conversationId]
          if (convState) {
            convState.streamingContent = convState.streamingContent + allChunks
            endWait(convState)
          }
        })
      }, THROTTLE_MS)

      updateTimeoutIds.set(conversationId, timeoutId)
    }
  },

  appendStreamingReasoningChunk: (conversationId: string, chunk: string) => {
    const convState = get().getConversationState(conversationId)
    if (!convState.isStreaming) return

    if (!pendingReasoningChunks.has(conversationId)) {
      pendingReasoningChunks.set(conversationId, [])
    }
    if (!reasoningUpdateScheduled.has(conversationId)) {
      reasoningUpdateScheduled.set(conversationId, false)
    }

    pendingReasoningChunks.get(conversationId)!.push(chunk)

    if (!reasoningUpdateScheduled.get(conversationId)) {
      reasoningUpdateScheduled.set(conversationId, true)

      // Clear any existing timeout to prevent leaks
      const existingTimeout = reasoningUpdateTimeoutIds.get(conversationId)
      if (existingTimeout !== undefined) {
        clearTimeout(existingTimeout)
      }

      // Use setTimeout for consistent throttling
      const timeoutId = setTimeout(() => {
        get().getConversationState(conversationId) // Ensure state exists
        const chunks = pendingReasoningChunks.get(conversationId) || []
        const allChunks = chunks.join('')
        pendingReasoningChunks.set(conversationId, [])
        reasoningUpdateScheduled.set(conversationId, false)
        reasoningUpdateTimeoutIds.delete(conversationId)

        set((draft) => {
          const convState = draft.conversationStates[conversationId]
          if (convState) {
            convState.streamingReasoningContent = convState.streamingReasoningContent + allChunks
            endWait(convState)
          }
        })
      }, THROTTLE_MS)

      reasoningUpdateTimeoutIds.set(conversationId, timeoutId)
    }
  },

  appendStreamingImage: (conversationId: string, imageUrl: string) => {
    get().getConversationState(conversationId)
    set((draft) => {
      const convState = draft.conversationStates[conversationId]
      if (convState) {
        const newLen = imageUrl.length
        const isDuplicate = convState.streamingImages.some((existing) => {
          if (existing === imageUrl) return true
          const diff = Math.abs(newLen - existing.length)
          return diff * 100 < Math.max(existing.length, 1) * 2
        })
        if (!isDuplicate) {
          convState.streamingImages.push(imageUrl)
        }
        endWait(convState)
      }
    })
  },

  setIsWaitingForAI: (conversationId: string, isWaiting: boolean) => {
    get().getConversationState(conversationId) // Ensure state exists
    set((draft) => {
      const convState = draft.conversationStates[conversationId]
      if (convState) {
        if (isWaiting && !convState.isWaitingForAI) {
          convState.waitingSince = Date.now()
          convState.respondingSince = null
          convState.preparing = null
        }
        convState.isWaitingForAI = isWaiting
      }
    })
  },

  setIsReasoningActive: (conversationId: string, isActive: boolean) => {
    get().getConversationState(conversationId) // Ensure state exists
    set((draft) => {
      const convState = draft.conversationStates[conversationId]
      if (convState) {
        convState.isReasoningActive = isActive
      }
    })
  },

  // Tool call streaming actions (MCP)
  addStreamingToolCall: (
    conversationId: string,
    toolCallId: string,
    toolName: string,
    toolInput: string
  ) => {
    get().getConversationState(conversationId) // Ensure state exists
    set((draft) => {
      const convState = draft.conversationStates[conversationId]
      if (convState) {
        // Calculate order based on existing tool calls
        const existingCount = Object.keys(convState.streamingToolCalls).length
        // Capture the content accumulated before this tool call started
        const contentBefore = convState.streamingContent
        // Capture the reasoning content accumulated before this tool call started
        // This allows proper interleaving of thinking blocks with tool calls
        const reasoningBefore = convState.streamingReasoningContent

        convState.streamingToolCalls[toolCallId] = {
          id: toolCallId,
          tool_name: toolName,
          tool_input: toolInput,
          // Queued until the backend reports it running (tools in a batch
          // run one after another)
          status: 'pending',
          order: existingCount,
          contentBefore: contentBefore,
          reasoningBefore: reasoningBefore,
        }
        // When a tool call starts, we're no longer waiting for AI
        endWait(convState)
      }
    })
  },

  updateStreamingToolCall: (conversationId: string, toolCallId: string, toolOutput: string) => {
    get().getConversationState(conversationId) // Ensure state exists
    set((draft) => {
      const convState = draft.conversationStates[conversationId]
      if (convState && convState.streamingToolCalls[toolCallId]) {
        convState.streamingToolCalls[toolCallId].tool_output = toolOutput
        convState.streamingToolCalls[toolCallId].status = 'success'
      }
    })
  },

  setTurnPreparing: (conversationId: string, step: PreparingStep | null) => {
    get().getConversationState(conversationId) // Ensure state exists
    set((draft) => {
      const convState = draft.conversationStates[conversationId]
      // Only before the first response event: later reports are stale
      if (!convState || !convState.isWaitingForAI) return
      if (!step) {
        convState.preparing = null
        return
      }
      // The same kind of step keeps its start time as it narrows down
      // (MCP servers finishing one by one)
      const since = convState.preparing?.step === step.step ? convState.preparing.since : Date.now()
      convState.preparing = { ...step, since }
    })
  },

  setStreamingToolCallRunning: (conversationId: string, toolCallId: string) => {
    get().getConversationState(conversationId) // Ensure state exists
    set((draft) => {
      const call = draft.conversationStates[conversationId]?.streamingToolCalls[toolCallId]
      if (call && call.status === 'pending') call.status = 'running'
    })
  },

  setStreamingToolCallFinished: (
    conversationId: string,
    toolCallId: string,
    durationMs: number | null
  ) => {
    get().getConversationState(conversationId) // Ensure state exists
    set((draft) => {
      const call = draft.conversationStates[conversationId]?.streamingToolCalls[toolCallId]
      if (!call) return
      // Done; its output arrives with the rest of the batch
      if (call.status === 'pending' || call.status === 'running') call.status = 'success'
      if (durationMs !== null) call.duration_ms = durationMs
    })
  },

  clearStreamingToolCalls: (conversationId: string) => {
    get().getConversationState(conversationId) // Ensure state exists
    set((draft) => {
      const convState = draft.conversationStates[conversationId]
      if (convState) {
        convState.streamingToolCalls = {}
      }
    })
  },
})
