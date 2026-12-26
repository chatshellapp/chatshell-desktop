import { useCallback } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useTranslation } from 'react-i18next'
import { useMessageStore } from '@/stores/message'
import { useRunFoldStore } from '@/stores/runFoldStore'
import { useProcessTimingStore } from '@/stores/processTimingStore'
import { runOutcomeOfEnding } from '@/stores/message/types'
import type { Message, MessageResources } from '@/types'
import type { RunEnding } from '@/types/generated/RunEnding'
import { primeMessageResources } from '@/lib/primed-message-resources'
import { considerAutoContinue } from '@/lib/auto-continue'
import { toast } from 'sonner'
import { logger } from '@/lib/logger'

/**
 * Handlers for chat streaming, completion, and error events
 */
export function useChatHandlers() {
  const handleStreamChunk = useCallback((convId: string, chunk: string) => {
    logger.info('[useChatEvents] Appending chunk to conversation:', convId)
    useProcessTimingStore.getState().pauseThinking(convId)
    useMessageStore.getState().appendStreamingChunk(convId, chunk)
  }, [])

  const handleStreamReasoningChunk = useCallback((convId: string, chunk: string) => {
    logger.info('[useChatEvents] Appending reasoning chunk to conversation:', convId)
    useProcessTimingStore.getState().markThinking(convId)
    useMessageStore.getState().appendStreamingReasoningChunk(convId, chunk)
  }, [])

  const handleChatComplete = useCallback(
    async (
      convId: string,
      message: Message | null,
      error?: string | null,
      ending?: RunEnding | null
    ) => {
      logger.info('[useChatEvents] handleChatComplete called', { conversation: convId, message })
      if (message) {
        // The live message stays until the saved reply can render complete:
        // swapping first showed the reply without its process (raw text, no
        // header) for a frame or more, then swapped again when its steps
        // loaded, instead of the fold collapsing in place.
        try {
          const fetched = await invoke<Record<string, MessageResources>>(
            'get_message_resources_batch',
            { messageIds: [message.id] }
          )
          primeMessageResources(message.id, fetched?.[message.id] ?? null)
        } catch (e) {
          // The transcript fetches them itself once the reply shows
          logger.error('Failed to prefetch reply resources', e)
        }
      }
      const store = useMessageStore.getState()
      const { stopRequested, waitingSince, respondingSince } = store.getConversationState(convId)
      if (message) {
        store.addMessage(convId, message)
        // A reply that kept partial output after a failure or a stop gets a
        // session outcome carrying the error; the saved row records only how
        // it ended (`outcome`), which shows after a reload.
        if (ending && ending.kind !== 'stopped') {
          store.setRunOutcome(convId, message.id, runOutcomeOfEnding(ending, error))
        } else if (ending || stopRequested) {
          store.setRunOutcome(convId, message.id, { kind: 'stopped' })
        } else {
          store.clearRunOutcome(convId, message.id)
        }
        // A toggle on the live run fold carries over to the saved reply
        useRunFoldStore.getState().adoptLiveOverride(convId, message.id)
        // Timed from the first response event, as the live header was
        useProcessTimingStore
          .getState()
          .adoptLive(convId, message.id, respondingSince ?? waitingSince)
      } else {
        // Stopped before any output: nothing was saved
        store.failTurn(convId, 'stopped', null)
        useRunFoldStore.getState().clearLiveOverride(convId)
        useProcessTimingStore.getState().clearLive(convId)
      }
      store.setIsStreaming(convId, false)
      store.setStreamingContent(convId, '')
      store.clearStreamingToolCalls(convId)
      if (message) {
        useMessageStore.setState((draft) => {
          const cs = draft.conversationStates[convId]
          if (cs) {
            cs.stopRequested = false
            cs.regenerateTargetId = null
            cs.continueTargetId = null
          }
        })
      }
      // The completed turn may have created a sibling variant (resend or
      // regenerate): refresh the navigator's sibling groups. Fire-and-forget.
      void store.refreshSiblingGroups(convId)
      store.processNextPendingMessage(convId)
      // A reply cut off by a dropped connection may continue by itself
      if (message && ending && ending.kind !== 'stopped') {
        void considerAutoContinue(convId, message.id, ending)
      }
    },
    []
  )

  const handleChatError = useCallback((convId: string, error: string) => {
    logger.info('[useChatEvents] handleChatError called', { conversation: convId, error })
    const store = useMessageStore.getState()
    store.failTurn(convId, 'failed', error)
    useRunFoldStore.getState().clearLiveOverride(convId)
    useProcessTimingStore.getState().clearLive(convId)
    store.clearStreamingToolCalls(convId)
    store.setIsStreaming(convId, false)
    // No-op while the failed turn pauses the queue
    store.processNextPendingMessage(convId)
  }, [])

  const handleReasoningStarted = useCallback((convId: string) => {
    logger.info('[useChatEvents] Reasoning started for conversation:', convId)
    const store = useMessageStore.getState()
    store.setIsReasoningActive(convId, true)
  }, [])

  const handleStreamImage = useCallback((convId: string, imageUrl: string) => {
    logger.info('[useChatEvents] Received generated image for conversation:', convId)
    useMessageStore.getState().appendStreamingImage(convId, imageUrl)
  }, [])

  const { t } = useTranslation('messages')

  // model_no_vision: images were stripped from the model's direct input;
  // attachments stay persisted and inspectable via the read tool.
  const handleChatWarning = useCallback(
    (convId: string, warning: string, images?: number) => {
      logger.info('[useChatEvents] Received chat warning:', { conversation: convId, warning })
      if (warning === 'model_no_vision' && (images ?? 0) > 0) {
        toast.info(t('imagesNotDirectlyViewable'), {
          description: t('imagesInspectViaReadTool'),
        })
      }
    },
    [t]
  )

  return {
    handleStreamChunk,
    handleStreamReasoningChunk,
    handleChatComplete,
    handleChatError,
    handleChatWarning,
    handleReasoningStarted,
    handleStreamImage,
  }
}
