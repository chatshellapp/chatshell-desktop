import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AutoReviewMarker } from '@/components/chat-view/AutoReviewMarker'
import { Wrench, ChevronDown, ChevronUp, XCircle, Loader2, Plug, Ban } from 'lucide-react'
import type { ToolCall } from '@/types'
import { parseToolName } from '@/lib/tool-name'
import type { ParsedToolName } from '@/lib/tool-name'
import {
  getToolInputSummary,
  getMcpToolInputSummary,
  formatDuration,
  ToolOutputRenderer,
  McpToolOutput,
} from './tool-output-renderers'
import { DiffStatsBadge } from './diff-view'
import { diffStatCounts } from '@/lib/tool-diff'
import { humanizeToolError } from '@/lib/tool-errors'

import { getToolIconByName } from '@/components/builtin-tool-icon'
import { useMcpStore, type McpToolProgress } from '@/stores/mcpStore'

// Latest server progress for a running MCP call. The card does not know its
// conversation, so look the display name up across conversations (only one
// call per tool name is realistically in flight at a time).
function findToolProgress(
  byConversation: Record<string, Record<string, McpToolProgress>>,
  toolName: string
): McpToolProgress | undefined {
  for (const perTool of Object.values(byConversation)) {
    const progress = perTool[toolName]
    if (progress) return progress
  }
  return undefined
}

function formatToolProgress(p: McpToolProgress): string {
  const count = p.total ? `${p.progress}/${p.total}` : `${p.progress}`
  return p.message ? `${p.message} (${count})` : count
}

// Re-export StreamingToolCall from store types for consistency
export type { StreamingToolCall } from '@/stores/message/types'
import type { StreamingToolCall } from '@/stores/message/types'

interface ToolCallPreviewProps {
  toolCall?: ToolCall
  streamingToolCall?: StreamingToolCall
  isStreaming?: boolean
  /** Open the body on first render. */
  defaultExpanded?: boolean
  /** Body only (input, output, error, review card), no header row: the
   * process inspector renders its own row above it. */
  bodyOnly?: boolean
}

// Format JSON for display with proper indentation.
// Built-in tool outputs are JSON-encoded by rig (e.g. strings get wrapped in quotes
// with escaped newlines), so we parse them. If the parsed result is a plain string,
// return it directly to preserve real newlines. Only re-serialize objects/arrays.
function formatJson(jsonString: string | undefined): string {
  if (!jsonString) return ''
  try {
    const parsed = JSON.parse(jsonString)
    if (typeof parsed === 'string') return parsed
    return JSON.stringify(parsed, null, 2)
  } catch {
    return jsonString
  }
}

// Tools that use specialized output renderers instead of generic JSON display
const SPECIALIZED_TOOLS = new Set([
  'web_search',
  'web_fetch',
  'read',
  'skill',
  'mcp_schema',
  'bash',
  'kill_shell',
  'ask_user',
  'edit',
  'write',
  'grep',
  'glob',
])

export function getToolIcon(parsed: ParsedToolName) {
  if (parsed.type === 'mcp') return Plug
  return getToolIconByName(parsed.toolName)
}

function StatusIcon({
  status,
  isStreaming,
  parsed,
}: {
  status: string
  isStreaming?: boolean
  parsed: ParsedToolName
}) {
  if (isStreaming || status === 'running' || status === 'pending') {
    return <Loader2 className="h-3.5 w-3.5 text-muted-foreground/70 flex-shrink-0 animate-spin" />
  }
  if (status === 'cancelled') {
    return <Ban className="h-3.5 w-3.5 text-muted-foreground/50 flex-shrink-0" />
  }
  if (status === 'error') {
    return <XCircle className="h-3.5 w-3.5 text-destructive flex-shrink-0" />
  }
  if (status === 'success') {
    const Icon = getToolIcon(parsed)
    return <Icon className="h-3.5 w-3.5 text-muted-foreground/70 flex-shrink-0" />
  }
  return <Wrench className="h-3.5 w-3.5 text-muted-foreground/70 flex-shrink-0" />
}

export function ToolNameDisplay({ rawName }: { rawName: string }) {
  const parsed = parseToolName(rawName)

  if (parsed.type === 'builtin') {
    return (
      <span className="text-xs text-muted-foreground truncate font-mono">{parsed.toolName}</span>
    )
  }

  return (
    <span className="text-xs text-muted-foreground truncate font-mono">
      {parsed.serverName}/{parsed.toolName}
    </span>
  )
}

function ErrorBlock({ error }: { error: string }) {
  const { t } = useTranslation('tools')
  const message = humanizeToolError(error)
  const isHumanized = message !== error
  return (
    <div className="space-y-1" data-testid="tool-error">
      <p className="text-xs text-destructive uppercase tracking-wider">
        {t('toolCallPreview.error')}
      </p>
      <div className="text-xs text-destructive leading-relaxed bg-destructive/10 rounded-md p-2">
        <p className="whitespace-pre-wrap break-words">{message}</p>
        {isHumanized && (
          <details className="mt-1">
            <summary className="text-2xs text-muted-foreground/60 cursor-pointer select-none">
              {t('toolCallPreview.rawErrorDetail')}
            </summary>
            <pre className="mt-1 text-xs text-destructive/80 whitespace-pre-wrap break-words overflow-x-auto">
              {error}
            </pre>
          </details>
        )}
      </div>
    </div>
  )
}

export function ToolCallPreview({
  toolCall,
  streamingToolCall,
  isStreaming = false,
  defaultExpanded = false,
  bodyOnly = false,
}: ToolCallPreviewProps) {
  const { t } = useTranslation('tools')
  const [isExpanded, setIsExpanded] = useState(defaultExpanded)

  const tc = toolCall || streamingToolCall
  if (!tc) return null

  const toolName = tc.tool_name
  const parsed = parseToolName(toolName)
  const toolInput = tc.tool_input
  const rawOutput = 'tool_output' in tc ? tc.tool_output : streamingToolCall?.tool_output
  const status = tc.status
  const error = 'error' in tc ? tc.error : streamingToolCall?.error
  const durationMs = toolCall?.duration_ms

  // Unwrap rig's JSON-encoded string outputs for built-in tools
  const toolOutput = useMemo(() => formatJson(rawOutput), [rawOutput])

  const hasInput = toolInput && toolInput !== '{}' && toolInput !== ''
  const hasOutput = rawOutput && rawOutput !== ''
  const hasError = error && error !== ''
  const canExpand = hasInput || hasOutput || hasError

  const isInProgress = isStreaming || status === 'running' || status === 'pending'
  const isBuiltin = parsed.type === 'builtin'
  // MCP server tools, and the built-in meta-tools that call a server tool
  // or read a server resource, share the MCP arguments/output renderer.
  const isMcp =
    parsed.type === 'mcp' ||
    parsed.toolName === 'mcp_tool_use' ||
    parsed.toolName === 'mcp_resource_read'
  const hasSpecializedRenderer = isBuiltin && SPECIALIZED_TOOLS.has(parsed.toolName)
  const mcpProgress = useMcpStore((s) =>
    isMcp && isInProgress ? findToolProgress(s.toolProgress, toolName) : undefined
  )

  const inputSummary = useMemo(
    () =>
      isBuiltin
        ? getToolInputSummary(parsed.toolName, toolInput)
        : getMcpToolInputSummary(toolInput),
    [isBuiltin, parsed.toolName, toolInput]
  )
  const diffStats = useMemo(() => {
    if (!isBuiltin) return null
    try {
      const input = toolInput ? JSON.parse(toolInput) : {}
      if (parsed.toolName === 'edit') {
        const edits = Array.isArray(input.edits) ? input.edits : []
        if (edits.length > 0) {
          let additions = 0
          let deletions = 0
          for (const edit of edits) {
            if (edit && typeof edit === 'object') {
              additions +=
                typeof edit.new_string === 'string' ? edit.new_string.split('\n').length : 0
              deletions +=
                typeof edit.old_string === 'string' ? edit.old_string.split('\n').length : 0
            }
          }
          return { additions, deletions }
        }
        return diffStatCounts(input.old_string ?? '', input.new_string ?? '')
      }
      if (parsed.toolName === 'write' && typeof input.content === 'string') {
        return { additions: input.content ? input.content.split('\n').length : 0, deletions: 0 }
      }
    } catch {
      // fall through to no badge
    }
    return null
  }, [isBuiltin, parsed.toolName, toolInput])
  const duration = formatDuration(durationMs)
  // The auto-review card names the action it judged: the command itself
  // for bash (the header summary is the model's description).
  const reviewSubject = useMemo(() => {
    if (isBuiltin && parsed.toolName === 'bash') {
      try {
        const command = toolInput ? JSON.parse(toolInput).command : null
        if (typeof command === 'string' && command) return command
      } catch {
        // fall back to the summary
      }
    }
    return inputSummary
  }, [isBuiltin, parsed.toolName, toolInput, inputSummary])

  if (bodyOnly) {
    // The detail and its review card span the step's full width alike.
    return (
      <div className="space-y-1.5">
        {/* One scroll height for every tool's detail in the inspector: the
            renderers' own height caps are lifted inside it. */}
        <div className="w-full rounded border border-muted/50 bg-muted/20 overflow-hidden">
          <div
            data-tool-detail-body="true"
            className="max-h-96 overflow-y-auto px-2.5 py-2.5 space-y-2.5 [&_*]:max-h-none"
          >
            {hasSpecializedRenderer ? (
              <ToolOutputRenderer
                toolName={parsed.toolName}
                toolInput={toolInput}
                toolOutput={toolOutput}
              />
            ) : isMcp ? (
              <McpToolOutput toolInput={toolInput} toolOutput={rawOutput} />
            ) : (
              <pre className="text-xs whitespace-pre-wrap break-words font-mono text-muted-foreground">
                {toolOutput || toolInput}
              </pre>
            )}
            {hasError && <ErrorBlock error={error ?? ''} />}
            {isInProgress && !hasOutput && !hasError && (
              <p className="text-xs text-muted-foreground/50 italic">
                {t('toolCallPreview.waitingForResult')}
              </p>
            )}
          </div>
        </div>
        <AutoReviewMarker toolCallId={tc.id} subject={reviewSubject} fullWidth />
      </div>
    )
  }

  const containerClass = isExpanded
    ? 'w-full rounded border border-muted/50 bg-muted/20 overflow-hidden'
    : isInProgress
      ? 'w-fit max-w-full rounded border border-muted/40 bg-muted/30 overflow-hidden'
      : 'w-fit max-w-full rounded border border-transparent bg-muted/20 overflow-hidden'

  return (
    <>
      <div className={containerClass}>
        {/* Header row */}
        <button
          onClick={() => canExpand && setIsExpanded(!isExpanded)}
          className={`flex items-center gap-2 px-2.5 py-1.5 w-full min-w-0 text-left transition-colors ${
            canExpand ? 'hover:bg-muted/30 cursor-pointer' : 'cursor-default'
          }`}
        >
          <StatusIcon status={status} isStreaming={isInProgress} parsed={parsed} />

          <ToolNameDisplay rawName={toolName} />

          {diffStats && !isInProgress && (
            <DiffStatsBadge additions={diffStats.additions} deletions={diffStats.deletions} />
          )}
          {inputSummary && (
            <span className="text-xs text-muted-foreground/50 truncate min-w-0 font-mono">
              {inputSummary}
            </span>
          )}

          {mcpProgress && (
            <span className="text-xs text-muted-foreground/60 truncate min-w-0 flex-shrink">
              {formatToolProgress(mcpProgress)}
            </span>
          )}

          {duration && !isInProgress && (
            <span className="text-xs text-muted-foreground/40 flex-shrink-0">{duration}</span>
          )}

          {canExpand && (
            <span className="flex items-center text-muted-foreground/60 flex-shrink-0 ml-auto">
              {isExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </span>
          )}
        </button>

        {/* Expandable content */}
        {isExpanded && canExpand && (
          <div className="border-t border-muted/50 px-2.5 py-2.5 space-y-2.5">
            {hasSpecializedRenderer ? (
              <ToolOutputRenderer
                toolName={parsed.toolName}
                toolInput={toolInput}
                toolOutput={toolOutput}
              />
            ) : isMcp ? (
              <McpToolOutput toolInput={toolInput} toolOutput={rawOutput} />
            ) : null}
            {hasError && <ErrorBlock error={error ?? ''} />}
            {isInProgress && !hasOutput && !hasError && (
              <p className="text-xs text-muted-foreground/50 italic">
                {t('toolCallPreview.waitingForResult')}
              </p>
            )}
          </div>
        )}
      </div>
      <AutoReviewMarker toolCallId={tc.id} subject={reviewSubject} />
    </>
  )
}

export function PendingToolCallPreview({ toolName }: { toolName: string }) {
  const { t } = useTranslation('tools')
  return (
    <div className="w-fit rounded bg-muted/30 border border-muted/40 overflow-hidden">
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <Loader2 className="h-3.5 w-3.5 text-muted-foreground/70 flex-shrink-0 animate-spin" />
        <ToolNameDisplay rawName={toolName} />
        <span className="text-xs text-muted-foreground/60">{t('toolCallPreview.calling')}</span>
      </div>
    </div>
  )
}
