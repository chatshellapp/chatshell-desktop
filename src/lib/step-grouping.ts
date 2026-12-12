import type { ProcessStep, ToolCall } from '@/types'
import { isThinkingStep, isToolCall, isContentBlock } from '@/types/process-step'

export interface ToolWithThinking {
  toolCall: ToolCall
  thinkingContent?: string
}

export type GroupedItem =
  | { kind: 'tool'; id: string; data: ToolWithThinking }
  | { kind: 'content'; id: string; content: string }
  | { kind: 'thinking'; id: string; content: string }

/**
 * Groups ordered process steps for display:
 * - Merges consecutive thinking steps into one block
 * - Attaches a thinking block to the tool call that follows it
 * - Passes through content blocks and thinking not followed by a tool call
 *
 * Collapsing is the process group's job (see RunFold); tool calls are not
 * grouped here.
 */
export function groupOrderedSteps(orderedSteps: ProcessStep[]): GroupedItem[] {
  const items: GroupedItem[] = []
  let pendingThinking: { id: string; content: string } | null = null

  const flushThinking = () => {
    if (!pendingThinking) return
    items.push({ kind: 'thinking', id: pendingThinking.id, content: pendingThinking.content })
    pendingThinking = null
  }

  for (const step of orderedSteps) {
    if (isThinkingStep(step)) {
      if (pendingThinking) {
        pendingThinking.content += '\n\n' + step.content
      } else {
        pendingThinking = { id: step.id, content: step.content }
      }
    } else if (isToolCall(step)) {
      items.push({
        kind: 'tool',
        id: step.id,
        data: { toolCall: step, thinkingContent: pendingThinking?.content },
      })
      pendingThinking = null
    } else if (isContentBlock(step)) {
      flushThinking()
      items.push({ kind: 'content', id: step.id, content: step.content })
    }
  }
  flushThinking()

  return items
}

/**
 * Splits a run into the fold (process) and what follows it (final answer).
 * The fold holds everything up to the last tool call plus thinking right
 * after it; the text from the first content block after the last tool call
 * on is the answer and stays outside. Without tool calls, the thinking
 * before the first answer text is the process (thinking is a process step,
 * design §4.5); with no thinking either there is no fold.
 */
export function splitRunItems(items: GroupedItem[]): {
  fold: GroupedItem[]
  after: GroupedItem[]
} {
  let lastTool = -1
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind === 'tool') {
      lastTool = i
      break
    }
  }
  if (lastTool < 0) {
    const firstContent = items.findIndex((item) => item.kind === 'content')
    const end = firstContent < 0 ? items.length : firstContent
    return { fold: items.slice(0, end), after: items.slice(end) }
  }
  const tail = items.slice(lastTool + 1)
  const firstContent = tail.findIndex((item) => item.kind === 'content')
  if (firstContent < 0) return { fold: items, after: [] }
  return {
    fold: items.slice(0, lastTool + 1 + firstContent),
    after: tail.slice(firstContent),
  }
}
