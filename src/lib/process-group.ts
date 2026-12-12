// Process group model for one assistant turn (thinking, tool calls, and the
// text between them), shared by the live and the saved transcript rows.
// Pure functions only, so the summary, labels, and default expansion are
// unit-testable. See internal-docs/features/chat-process-ui-redesign.md.

import type { AutoReviewMarkerKind } from '@/stores/autoReviewStore'

export type ProcessStepStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'skipped'
  | 'blocked'

export type ProcessGroupStatus =
  | 'running'
  | 'completed'
  | 'partially_failed'
  | 'failed'
  | 'canceled'
  | 'blocked'

/** Label family of a tool: each has a running and a completed form. */
export type ToolLabelKind =
  | 'webSearch'
  | 'webFetch'
  | 'bash'
  | 'killShell'
  | 'read'
  | 'write'
  | 'edit'
  | 'glob'
  | 'grep'
  | 'mcp'
  | 'mcpSchema'
  | 'mcpResource'
  | 'askUser'
  | 'skill'
  | 'generic'

const BUILTIN_LABEL_KINDS: Record<string, ToolLabelKind> = {
  web_search: 'webSearch',
  web_fetch: 'webFetch',
  bash: 'bash',
  kill_shell: 'killShell',
  read: 'read',
  write: 'write',
  edit: 'edit',
  glob: 'glob',
  grep: 'grep',
  ask_user: 'askUser',
  skill: 'skill',
  // MCP meta-tools: call a server tool, look up a tool's schema, read a
  // server resource.
  mcp_tool_use: 'mcp',
  mcp_schema: 'mcpSchema',
  mcp_resource_read: 'mcpResource',
}

/** Label family for a parsed tool name; MCP tools share one label. */
export function toolLabelKind(toolName: string, isMcp: boolean): ToolLabelKind {
  if (isMcp) return 'mcp'
  return BUILTIN_LABEL_KINDS[toolName] ?? 'generic'
}

/** Review outcomes that stopped the tool from running. */
const BLOCKING_REVIEWS: ReadonlySet<AutoReviewMarkerKind> = new Set([
  'denied',
  'failed',
  'jail_denied',
])

/**
 * Step status of a tool call. A stored status (`success`, `error`,
 * `cancelled`, `running`, `pending`) is mapped to the shared vocabulary; an
 * auto-review block that was not overridden wins, because the tool did not
 * run.
 */
export function toolStepStatus(
  rawStatus: string,
  review?: { kind: AutoReviewMarkerKind; overridden: boolean } | null
): ProcessStepStatus {
  if (review && !review.overridden && BLOCKING_REVIEWS.has(review.kind)) return 'blocked'
  switch (rawStatus) {
    case 'pending':
      return 'pending'
    case 'running':
      return 'running'
    case 'error':
      return 'failed'
    case 'cancelled':
      return 'canceled'
    case 'skipped':
      return 'skipped'
    default:
      return 'completed'
  }
}

export interface ProcessToolInput {
  id: string
  labelKind: ToolLabelKind
  status: ProcessStepStatus
}

export interface ProcessGroupInput {
  /** The run is still streaming. */
  live: boolean
  /** Session outcome of a saved run that did not end normally. */
  outcome?: 'failed' | 'stopped'
  /** Thinking blocks in the group (thinking is a step, never a tool). */
  thinkingBlocks: number
  /** Thinking is streaming right now. */
  thinkingActive: boolean
  tools: ProcessToolInput[]
}

export type ActiveStep = { kind: 'thinking' } | { kind: 'tool'; labelKind: ToolLabelKind } | null

export interface ProcessGroupSummary {
  status: ProcessGroupStatus
  /** Every requested tool step, including blocked, failed, and canceled. */
  toolCount: number
  failedCount: number
  blockedCount: number
  hasThinking: boolean
  /** What the collapsed header shows while the group runs. */
  active: ActiveStep
  /** A failed or blocked step the user should see without expanding. */
  needsAttention: boolean
}

export function summarizeProcessGroup(input: ProcessGroupInput): ProcessGroupSummary {
  const toolCount = input.tools.length
  const failedCount = input.tools.filter((t) => t.status === 'failed').length
  const blockedCount = input.tools.filter((t) => t.status === 'blocked').length
  const completedCount = input.tools.filter((t) => t.status === 'completed').length

  let status: ProcessGroupStatus
  if (input.live) status = 'running'
  else if (input.outcome === 'failed') status = 'failed'
  else if (input.outcome === 'stopped') status = 'canceled'
  else if (toolCount > 0 && blockedCount === toolCount) status = 'blocked'
  else if (failedCount + blockedCount > 0 && completedCount > 0) status = 'partially_failed'
  else if (toolCount > 0 && failedCount + blockedCount === toolCount) status = 'failed'
  else if (input.tools.some((t) => t.status === 'canceled')) status = 'canceled'
  else status = 'completed'

  let active: ActiveStep = null
  if (input.live) {
    // Tools execute one after another: the first unfinished call is the
    // one running now (calls the model issued together all arrive as
    // started at once).
    const running = input.tools.find((t) => t.status === 'running' || t.status === 'pending')
    if (running) active = { kind: 'tool', labelKind: running.labelKind }
    else if (input.thinkingActive) active = { kind: 'thinking' }
  }

  return {
    status,
    toolCount,
    failedCount,
    blockedCount,
    hasThinking: input.thinkingBlocks > 0,
    active,
    needsAttention: failedCount + blockedCount > 0,
  }
}

/**
 * Default expansion: open while running, so text the model writes between
 * tool calls stays where it appeared; collapsed once complete with an
 * answer; expanded when the process is the only result or a step needs
 * action. A manual toggle always wins and is applied by the caller.
 */
export function defaultProcessExpanded(summary: ProcessGroupSummary, hasAnswer: boolean): boolean {
  if (summary.status === 'running') return true
  if (summary.needsAttention) return true
  return !hasAnswer
}

/** Whole minutes and remaining seconds, for "1 min 5 s" style copy. */
export function splitDuration(ms: number): { minutes: number; seconds: number } {
  const total = Math.max(0, Math.floor(ms / 1000))
  return { minutes: Math.floor(total / 60), seconds: total % 60 }
}

/**
 * Turn duration of a saved reply this session did not time: the reply row
 * is written when the run ends, so its gap to the user message is the run
 * time. Only valid for the first reply to that message; a regenerated reply
 * started later than the user message.
 */
export function savedWallMs(
  userCreatedAt: string | undefined,
  replyCreatedAt: string,
  isFirstReply: boolean
): number | undefined {
  if (!userCreatedAt || !isFirstReply) return undefined
  const ms = Date.parse(replyCreatedAt) - Date.parse(userCreatedAt)
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined
}

/** Duration copy value: "12s", "1m 5s", "1h 2m". */
export function formatProcessDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes < 60) return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours}h ${rest}m` : `${hours}h`
}

/**
 * Streaming reasoning as one line of plain text for the thought ticker:
 * Markdown emphasis, heading and code marks are dropped and all whitespace
 * collapses to single spaces. Character-wise, so the result only grows at
 * its end while the reasoning streams. Null when there is nothing to show.
 */
export function flattenThought(text: string): string | null {
  const flat = text
    .replace(/[*_`#>~]+/g, '')
    .replace(/\s+/g, ' ')
    .trimStart()
  return flat.length > 0 ? flat : null
}
