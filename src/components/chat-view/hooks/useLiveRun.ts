import { useMemo } from 'react'
import { parseThinkingContent } from '@/lib/utils'
import { citationSources } from '@/lib/citations'
import type { CitationSource } from '@/lib/citations'
import type { TurnPreparing } from '@/stores/message/types'
import type { ProcessStepItem } from '../ProcessGroup'
import { useStreamingState } from './useStreamingState'

/** The answer text of `raw`: as it arrived when it holds no `<think>`
 * part (the parser trims, and a continuation's leading space is part of
 * its join to the reply it continues). */
function answerText(raw: string, parsed: ReturnType<typeof parseThinkingContent>): string {
  return parsed.thinkingContent === null && !parsed.isThinkingInProgress ? raw : parsed.content
}

/** The running turn of a conversation, shaped for display. */
export interface LiveRun {
  /** Thinking, tool calls and the text between them, in order. */
  processSteps: ProcessStepItem[]
  /** The text after the last tool call (all text without tool calls). */
  finalContent: string
  /** Whether any step is a tool call. */
  hasToolCalls: boolean
  /** The model is writing text (not thinking or waiting on a tool). */
  isWritingText: boolean
  isStreaming: boolean
  /** Submitted, no response event yet. */
  isWaitingForAI: boolean
  /** When the header clock starts (first response event, else submit). */
  startedAt: number | undefined
  preparing: TurnPreparing | null
  streamingImages: string[]
  citations: CitationSource[]
}

/**
 * The live run of `conversationId`: its process steps and answer text,
 * built from the high-frequency streaming state. Subscribe only from the
 * row that shows the live run (streaming isolation invariant): the
 * streaming reply, or the reply a continuation streams into.
 */
export function useLiveRun(conversationId: string): LiveRun {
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
  } = useStreamingState(conversationId)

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

  const hasStreamingToolCalls = Object.keys(streamingToolCalls).length > 0

  // Show thinking when reasoning has actually started (received first reasoning chunk)
  // This provides visual feedback that reasoning models (GPT-5, o1, etc.) are actively thinking
  const showThinkingPlaceholder = isReasoningActive

  // Sort tool calls by order for proper display
  const sortedToolCalls = Object.values(streamingToolCalls).sort((a, b) => a.order - b.order)
  const citations = useMemo(
    () => citationSources(Object.values(streamingToolCalls)),
    [streamingToolCalls]
  )

  // Check if we have interleaved content (tool calls with content or reasoning before them)
  const hasInterleavedContent =
    hasStreamingToolCalls &&
    sortedToolCalls.some(
      (tc) =>
        (tc.contentBefore && tc.contentBefore.length > 0) ||
        (tc.reasoningBefore && tc.reasoningBefore.length > 0)
    )

  // Calculate the content to display after all tool calls
  let finalContent = isWaitingForAI ? '' : answerText(streamingContent, parsedStreaming)
  if (hasInterleavedContent && sortedToolCalls.length > 0) {
    const lastToolCall = sortedToolCalls[sortedToolCalls.length - 1]
    const lastContentLength = lastToolCall.contentBefore?.length || 0
    if (streamingContent.length > lastContentLength) {
      const rawSegment = streamingContent.slice(lastContentLength)
      finalContent = answerText(rawSegment, parseThinkingContent(rawSegment))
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
      if (thinkingParts.length > 0) {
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
      if (remainingReasoning.trim()) {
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
      if (parsed.thinkingContent?.trim()) {
        processSteps.push({
          kind: 'thinking',
          id: 'remaining-xml-thinking',
          content: parsed.thinkingContent,
          active: parsed.isThinkingInProgress,
        })
      }
    }
  } else {
    // The thinking step appears with the first reasoning event.
    if (showThinkingPlaceholder || combinedThinkingContent) {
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

  return {
    processSteps,
    // Content is shown once the model has responded
    finalContent: isWaitingForAI ? '' : finalContent,
    hasToolCalls: hasStreamingToolCalls,
    isWritingText,
    isStreaming,
    isWaitingForAI,
    // The running time counts from the first response event, not from
    // submit: the wait shows the spinner alone
    startedAt: respondingSince ?? waitingSince ?? undefined,
    preparing,
    streamingImages,
    citations,
  }
}
