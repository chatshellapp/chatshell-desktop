import { useState, useMemo } from 'react'
import { useStreamingState } from './hooks/useStreamingState'
import { ChatMessage } from '@/components/chat-message'
import {
  AttachmentPreview,
  ImageLightbox,
  type ImageAttachmentData,
} from '@/components/attachment-preview'
import { parseThinkingContent } from '@/lib/utils'
import { liveRunFoldKey } from '@/stores/runFoldStore'
import type { Message, UrlStatus } from '@/types'
import type { MessageResources } from '@/types/message-resources'
import { CHAT_CONFIG } from './utils'
import type { DisplayInfo } from './hooks'
import { useTranslation } from 'react-i18next'
import { ProcessGroup, type ProcessStepItem } from './ProcessGroup'

interface StreamingMessageProps {
  conversationId: string
  /** Last user message of the loaded window; assistant resources hang off it. */
  lastUserMessage: Message | null
  messageResources: Record<string, MessageResources>
  urlStatuses: Record<string, Record<string, UrlStatus>>
  getDisplayInfo: () => DisplayInfo
  onCopy: () => void
  onExportAll: () => void
  onExportConversation: () => void
  onExportMessage: () => void
}

export function StreamingMessage({
  conversationId,
  lastUserMessage,
  messageResources,
  urlStatuses,
  getDisplayInfo,
  onCopy,
  onExportAll,
  onExportConversation,
  onExportMessage,
}: StreamingMessageProps) {
  const { t } = useTranslation('chat')
  const {
    streamingContent,
    streamingReasoningContent,
    isReasoningActive,
    isWaitingForAI,
    waitingSince,
    respondingSince,
    preparing,
    isStreaming,
    streamingToolCalls,
    streamingImages,
    pendingSearchDecisions,
  } = useStreamingState(conversationId)
  const info = getDisplayInfo()

  // Parse thinking content from streaming output (XML tags like <think>)
  const parsedStreaming = isWaitingForAI
    ? { content: '', thinkingContent: null, isThinkingInProgress: false }
    : parseThinkingContent(streamingContent)

  // Combine API-provided reasoning (GPT-5, Gemini) with XML-parsed thinking
  // API reasoning takes precedence as it's the native format for reasoning models
  const combinedThinkingContent = streamingReasoningContent || parsedStreaming.thinkingContent
  // API reasoning has no closing tag: it is over once answer text (or a tool
  // call) starts arriving. isReasoningActive stays set for the whole stream.
  const answerStarted = parsedStreaming.content.trim().length > 0
  const isThinkingInProgress =
    isStreaming &&
    (streamingReasoningContent ? !answerStarted : parsedStreaming.isThinkingInProgress)

  // Get resources for the last user message (passed in by the parent; the
  // parent already searched the low-frequency messages window)

  // Build headerContent with contexts, steps, and thinking preview
  const lastUserResources = lastUserMessage
    ? messageResources[lastUserMessage.id] || {
        attachments: [],
        contexts: [],
        steps: [],
      }
    : { attachments: [], contexts: [], steps: [] }

  // Only get search results - fetch results from search are shown inside SearchResultPreview
  const searchResultContexts = lastUserResources.contexts.filter((c) => c.type === 'search_result')
  // Get search decisions from steps
  const searchDecisionSteps = lastUserResources.steps.filter((s) => s.type === 'search_decision')

  const hasPendingDecision = lastUserMessage ? pendingSearchDecisions[lastUserMessage.id] : false
  const hasStreamingToolCalls = Object.keys(streamingToolCalls).length > 0

  // Show thinking when reasoning has actually started (received first reasoning chunk)
  // This provides visual feedback that reasoning models (GPT-5, o1, etc.) are actively thinking
  // Note: We only show thinking when:
  // 1. isReasoningActive is true (not during the initial waiting phase)
  // 2. Search decision process is resolved - either:
  //    - No pending decision was started, OR
  //    - The search decision step has been loaded
  // This ensures the "Deciding if web search is needed..." / "No search needed" UI
  // appears BEFORE the thinking placeholder
  const searchDecisionResolved = !hasPendingDecision || searchDecisionSteps.length > 0
  const showThinkingPlaceholder = isReasoningActive && searchDecisionResolved

  // Sort tool calls by order for proper display
  const sortedToolCalls = Object.values(streamingToolCalls).sort((a, b) => a.order - b.order)

  // Check if we have interleaved content (tool calls with content or reasoning before them)
  const hasInterleavedContent =
    hasStreamingToolCalls &&
    sortedToolCalls.some(
      (tc) =>
        (tc.contentBefore && tc.contentBefore.length > 0) ||
        (tc.reasoningBefore && tc.reasoningBefore.length > 0)
    )

  // Calculate the content to display after all tool calls
  let finalContent = parsedStreaming.content
  if (hasInterleavedContent && sortedToolCalls.length > 0) {
    const lastToolCall = sortedToolCalls[sortedToolCalls.length - 1]
    const lastContentLength = lastToolCall.contentBefore?.length || 0
    if (streamingContent.length > lastContentLength) {
      const rawSegment = streamingContent.slice(lastContentLength)
      const parsed = parseThinkingContent(rawSegment)
      finalContent = parsed.content
    } else {
      finalContent = ''
    }
  }

  // Process steps in display order: thinking, tool calls, and text between
  // tool calls. They form the live process group; the answer after the last
  // tool call renders outside it.
  const processSteps: ProcessStepItem[] = []
  const toolIsLive = (status: string) =>
    isStreaming && (status === 'running' || status === 'pending')

  if (hasInterleavedContent) {
    for (let index = 0; index < sortedToolCalls.length; index++) {
      const toolCall = sortedToolCalls[index]

      // API reasoning that arrived since the previous tool call
      let reasoningSegment = ''
      if (index === 0) {
        reasoningSegment = toolCall.reasoningBefore || ''
      } else {
        const prevReasoningLength = sortedToolCalls[index - 1].reasoningBefore?.length || 0
        if ((toolCall.reasoningBefore?.length || 0) > prevReasoningLength) {
          reasoningSegment = (toolCall.reasoningBefore || '').slice(prevReasoningLength)
        }
      }

      // Text since the previous tool call, with any XML thinking extracted
      let contentSegment = ''
      let xmlThinkingSegment: string | null = null
      const prevContentLength =
        index === 0 ? 0 : sortedToolCalls[index - 1].contentBefore?.length || 0
      const currentContentLength = toolCall.contentBefore?.length || 0
      if (currentContentLength > prevContentLength) {
        const rawSegment = (toolCall.contentBefore || '').slice(prevContentLength)
        const parsed = parseThinkingContent(rawSegment)
        contentSegment = parsed.content
        xmlThinkingSegment = parsed.thinkingContent
      }

      // Chronological order within the gap since the previous tool call:
      // the thinking, then the text, then this call. Attaching the
      // thinking to the call moved it below text it came before.
      const thinkingParts = [reasoningSegment, xmlThinkingSegment].filter(
        (p): p is string => !!p && p.trim().length > 0
      )
      if (thinkingParts.length > 0 && searchDecisionResolved) {
        processSteps.push({
          kind: 'thinking',
          id: `thinking-${index}`,
          content: thinkingParts.join('\n\n'),
          active: false,
        })
      }
      if (contentSegment.trim()) {
        processSteps.push({ kind: 'content', id: `content-${index}`, content: contentSegment })
      }
      processSteps.push({
        kind: 'tool',
        id: toolCall.id,
        toolCall,
        streaming: toolIsLive(toolCall.status),
      })
    }

    // Reasoning/thinking after the last tool call
    const lastToolCall = sortedToolCalls[sortedToolCalls.length - 1]
    const lastReasoningLength = lastToolCall?.reasoningBefore?.length || 0
    if (streamingReasoningContent.length > lastReasoningLength) {
      const remainingReasoning = streamingReasoningContent.slice(lastReasoningLength)
      if (remainingReasoning.trim() && searchDecisionResolved) {
        processSteps.push({
          kind: 'thinking',
          id: 'remaining-api-reasoning',
          content: remainingReasoning,
          active: isStreaming && !finalContent.trim(),
        })
      }
    }
    const lastContentLength = lastToolCall?.contentBefore?.length || 0
    if (streamingContent.length > lastContentLength) {
      const parsed = parseThinkingContent(streamingContent.slice(lastContentLength))
      if (parsed.thinkingContent?.trim() && searchDecisionResolved) {
        processSteps.push({
          kind: 'thinking',
          id: 'remaining-xml-thinking',
          content: parsed.thinkingContent,
          active: parsed.isThinkingInProgress,
        })
      }
    }
  } else {
    // The thinking step appears with the first reasoning event, once the
    // search decision is resolved.
    if (searchDecisionResolved && (showThinkingPlaceholder || combinedThinkingContent)) {
      processSteps.push({
        kind: 'thinking',
        id: 'thinking',
        content: combinedThinkingContent || '',
        active:
          !hasStreamingToolCalls &&
          ((showThinkingPlaceholder && !answerStarted) || isThinkingInProgress),
      })
    }
    for (const toolCall of sortedToolCalls) {
      processSteps.push({
        kind: 'tool',
        id: toolCall.id,
        toolCall,
        streaming: toolIsLive(toolCall.status),
      })
    }
  }

  // The bottom spinner marks where text arrives: shown only while the model
  // writes text, hidden while it thinks or a tool call is pending or
  // running (the step line shows that activity, and the header spinner
  // shows the turn runs).
  const isWritingText =
    !isWaitingForAI &&
    !processSteps.some(
      (step) =>
        (step.kind === 'thinking' && step.active) || (step.kind === 'tool' && step.streaming)
    )

  // The turn header is the first line from submit on: the pre-token
  // spinner alone, then "Thinking/Working for X seconds" on the same
  // line, so nothing above the reply disappears.
  const streamingHeaderContent = (
    <div className="space-y-1.5 mb-2">
      <ProcessGroup
        foldKey={liveRunFoldKey(conversationId)}
        live={isStreaming || isWaitingForAI}
        waiting={isWaitingForAI}
        // The running time counts from the first response event, not
        // from submit: the wait shows the spinner alone
        startedAt={respondingSince ?? waitingSince ?? undefined}
        hasAnswer={finalContent.trim().length > 0 || streamingImages.length > 0}
        steps={processSteps}
        preparing={preparing}
      />
      {hasPendingDecision && searchDecisionSteps.length === 0 && (
        <AttachmentPreview pendingSearchDecision={true} />
      )}
      {searchDecisionSteps.map((step) => (
        <AttachmentPreview key={step.id} step={step} />
      ))}
      {/* Search results (fetch results from search are shown inside) */}
      {searchResultContexts.map((context) => (
        <AttachmentPreview
          key={context.id}
          context={context}
          urlStatuses={lastUserMessage ? urlStatuses[lastUserMessage.id] : undefined}
          messageId={lastUserMessage?.id}
        />
      ))}
    </div>
  )

  // Only show content when:
  // 1. Not waiting for AI, AND
  // 2. Search decision is resolved (no pending decision, or decision step exists)
  // This ensures the "No search needed" UI appears BEFORE the response content
  const showContent = !isWaitingForAI && searchDecisionResolved

  const contentWithImages = showContent ? finalContent : ''

  const streamingImageData: ImageAttachmentData[] = useMemo(
    () =>
      streamingImages.map((url, i) => ({
        id: `streaming-${i}`,
        fileName: `generated-image-${i + 1}.png`,
        base64: url,
      })),
    [streamingImages]
  )

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)

  const streamingImagesContent =
    streamingImageData.length > 0 ? (
      <div className="flex flex-wrap gap-3 mt-3">
        {streamingImageData.map((img, index) => (
          <button
            key={img.id}
            type="button"
            onClick={() => setLightboxIndex(index)}
            className="cursor-pointer rounded-lg overflow-hidden hover:opacity-90 transition-opacity"
          >
            <img
              src={img.base64}
              alt={img.fileName}
              className="max-w-full md:max-w-[512px] h-auto rounded-lg shadow-sm"
              loading="lazy"
            />
          </button>
        ))}
        {lightboxIndex !== null && (
          <ImageLightbox
            images={streamingImageData}
            initialIndex={lightboxIndex}
            onClose={() => setLightboxIndex(null)}
          />
        )}
      </div>
    ) : null

  return (
    <ChatMessage
      key={isWaitingForAI ? 'waiting' : 'streaming'}
      role="assistant"
      content={contentWithImages}
      timestamp={t('now')}
      displayName={info.displayName}
      senderType={info.senderType}
      modelLogo={info.modelLogo}
      assistantLogo={info.assistantLogo}
      avatarBg={info.avatarBg}
      avatarText={info.avatarText}
      assistantName={info.assistantName}
      assistantRole={info.assistantRole}
      assistantDescription={info.assistantDescription}
      assistantModelName={info.assistantModelName}
      assistantModelId={info.assistantModelId}
      userMessageAlign={CHAT_CONFIG.userMessageAlign}
      userMessageShowBackground={CHAT_CONFIG.userMessageShowBackground}
      isLoading={isWaitingForAI || !searchDecisionResolved}
      // The waiting state lives in the turn header above
      loadingContent={isWaitingForAI ? <></> : undefined}
      isStreaming={isStreaming}
      showStreamingIndicator={isWritingText}
      headerContent={streamingHeaderContent}
      footerContent={streamingImagesContent}
      onCopy={onCopy}
      onExportAll={onExportAll}
      onExportConversation={onExportConversation}
      onExportMessage={onExportMessage}
    />
  )
}
