import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useShallow } from 'zustand/react/shallow'
import {
  AlertCircle,
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  CircleSlash,
  Lightbulb,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  XCircle,
} from 'lucide-react'
import { ToolCallPreview } from '@/components/attachment-preview/tool-call-preview'
import {
  resolveToolIcon,
  useToolIconContext,
  type ToolIconComponent,
  type ToolIconContext,
} from '@/components/mcp-server-icon'
import {
  formatDuration,
  getMcpToolInputSummary,
  getToolInputSummary,
} from '@/components/attachment-preview/tool-output-renderers'
import { MarkdownContent } from '@/components/markdown-content'
import { AnimatedCollapse } from './AnimatedCollapse'
import { MorphSpinner } from '@/components/ui/morph-spinner'
import { parseToolName } from '@/lib/tool-name'
import {
  defaultProcessExpanded,
  flattenThought,
  splitDuration,
  summarizeProcessGroup,
  toolLabelKind,
  toolStepStatus,
  type ProcessStepStatus,
  type ToolLabelKind,
} from '@/lib/process-group'
import { cn } from '@/lib/utils'
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion'
import { useAutoReviewStore, type AutoReviewMarker } from '@/stores/autoReviewStore'
import { useProcessMarkStore } from '@/stores/processMarkStore'
import { clusterFoldKey, useRunFoldStore } from '@/stores/runFoldStore'
import type { RunOutcome, StreamingToolCall, TurnPreparing } from '@/stores/message/types'
import type { ToolCall } from '@/types'

/** A tool call as either the saved row or the live streaming entry. */
type AnyToolCall = ToolCall | StreamingToolCall

export type ProcessStepItem =
  | { kind: 'thinking'; id: string; content: string; active: boolean }
  | {
      kind: 'tool'
      id: string
      toolCall: AnyToolCall
      /** Thinking that led to this call; its own entry before the call. */
      thinkingContent?: string
      /** The call is still running in the live stream. */
      streaming: boolean
    }
  | { kind: 'content'; id: string; content: string }

/** One entry of a merged step line: a tool call or a thinking block. */
export type ClusterEntry =
  | { kind: 'thinking'; id: string; content: string; active: boolean }
  | { kind: 'tool'; id: string; toolCall: AnyToolCall; streaming: boolean }

export type Segment =
  | { kind: 'content'; id: string; content: string }
  | { kind: 'cluster'; id: string; entries: ClusterEntry[] }

/** Consecutive tool calls and thinking merge into one line; the text the
 * model writes between them stays body text. A line's id is its first tool
 * call id (stable from the live run to the saved reply). */
export function segmentSteps(steps: ProcessStepItem[]): Segment[] {
  const segments: Segment[] = []
  let entries: ClusterEntry[] = []
  const flush = () => {
    if (entries.length === 0) return
    const firstTool = entries.find((e) => e.kind === 'tool')
    segments.push({ kind: 'cluster', id: (firstTool ?? entries[0]).id, entries })
    entries = []
  }
  for (const step of steps) {
    if (step.kind === 'content') {
      flush()
      segments.push(step)
    } else if (step.kind === 'thinking') {
      entries.push(step)
    } else {
      if (step.thinkingContent) {
        entries.push({
          kind: 'thinking',
          id: `${step.id}:thinking`,
          content: step.thinkingContent,
          active: false,
        })
      }
      entries.push({
        kind: 'tool',
        id: step.id,
        toolCall: step.toolCall,
        streaming: step.streaming,
      })
    }
  }
  flush()
  return segments
}

interface ProcessGroupProps {
  /** Message id, or the live key while streaming. */
  foldKey: string
  live: boolean
  /** Live run with no event yet (pre-token). */
  waiting?: boolean
  /** Submit time of a live run (epoch ms); the header clock counts from it. */
  startedAt?: number
  outcome?: RunOutcome
  /** The final answer exists (text after the process, or images/files). */
  hasAnswer: boolean
  steps: ProcessStepItem[]
  /** Turn duration of a finished run; omitted when unknown. */
  wallMs?: number
  /** While waiting: a preparation step that may hold up the request. */
  preparing?: TurnPreparing | null
}

/** A preparation step is named only once it has run this long, so fast
 * sends show the spinner alone. */
export const PREPARING_NOTE_AFTER_MS = 1000

/** True once `since + delay` has passed (re-renders at that moment). */
function useElapsed(since: number | undefined, delay: number): boolean {
  const [, setTick] = useState(0)
  const due = since === undefined ? undefined : since + delay
  useEffect(() => {
    if (due === undefined) return
    const wait = due - Date.now()
    if (wait <= 0) return
    const id = setTimeout(() => setTick((n) => n + 1), wait)
    return () => clearTimeout(id)
  }, [due])
  return due !== undefined && Date.now() >= due
}

/** The header note for a slow preparation step. */
function preparingNote(preparing: TurnPreparing, t: TFunction): string {
  if (preparing.step === 'attachments') {
    return t('process.preparingStep.attachments', { count: preparing.count })
  }
  const [first, ...rest] = preparing.servers
  return rest.length === 0
    ? t('process.preparingStep.mcp', { server: first })
    : t('process.preparingStep.mcpMore', { server: first, count: rest.length })
}

const ICON = 'h-3.5 w-3.5 shrink-0'
/** Same styling as the answer body (ChatMessage content). */
const BODY_TEXT = 'text-base text-foreground prose prose-sm dark:prose-invert max-w-none'

interface StepView {
  status: ProcessStepStatus
  labelKind: ToolLabelKind
  review: AutoReviewMarker | undefined
}

function stepViewFor(toolCall: AnyToolCall, review: AutoReviewMarker | undefined): StepView {
  const parsed = parseToolName(toolCall.tool_name)
  return {
    status: toolStepStatus(toolCall.status, review),
    labelKind: toolLabelKind(parsed.toolName, parsed.type === 'mcp'),
    review,
  }
}

/** "49 seconds", "1 min 5 s". */
export function formatTurnDuration(ms: number, t: TFunction): string {
  const { minutes, seconds } = splitDuration(ms)
  if (minutes === 0) return t('process.seconds', { count: seconds })
  if (seconds === 0) return t('process.minutes', { minutes })
  return t('process.minutesSeconds', { minutes, seconds })
}

/** Re-renders every second while `active`; returns the current time. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])
  return now
}

/**
 * The process of one assistant turn. A header line carries the turn's time
 * ("Working for 12 seconds" while it runs, "Worked for 49 seconds" once
 * done) and folds the process; the final answer renders outside. Inside,
 * text the model writes between tool calls reads as body text, and each
 * run of consecutive tool calls and thinking is one line. Clicking a line
 * expands its entries right below it in the chat, and each entry expands
 * to its full detail.
 */
export function ProcessGroup({
  foldKey,
  live,
  waiting = false,
  startedAt,
  outcome,
  hasAnswer,
  steps,
  wallMs,
  preparing,
}: ProcessGroupProps) {
  const { t } = useTranslation('chat')
  const override = useRunFoldStore((state) => state.overrides[foldKey])
  const setExpanded = useRunFoldStore((state) => state.setExpanded)
  const toolIds = useMemo(() => steps.flatMap((s) => (s.kind === 'tool' ? [s.id] : [])), [steps])
  const reviews = useAutoReviewStore(useShallow((state) => toolIds.map((id) => state.markers[id])))
  const reviewById = useMemo(
    () => new Map(toolIds.map((id, index) => [id, reviews[index]])),
    [toolIds, reviews]
  )
  const overrides = useRunFoldStore((state) => state.overrides)
  const now = useNow(live)

  const segments = useMemo(() => segmentSteps(steps), [steps])
  const toolSteps = steps.filter(
    (s): s is Extract<ProcessStepItem, { kind: 'tool' }> => s.kind === 'tool'
  )
  const summary = summarizeProcessGroup({
    live,
    outcome: outcome?.kind === 'limited' ? undefined : outcome?.kind,
    thinkingBlocks: steps.filter((s) => s.kind === 'thinking').length,
    thinkingActive: steps.some((s) => s.kind === 'thinking' && s.active),
    tools: toolSteps.map((s) => {
      const view = stepViewFor(s.toolCall, reviewById.get(s.id))
      return { id: s.id, labelKind: view.labelKind, status: view.status }
    }),
  })
  const hasSteps = steps.length > 0
  // A reply that just finished streaming mounts open, as the live run was,
  // then folds on the next frame so the automatic collapse animates.
  const justSaved = useRunFoldStore((state) => state.justSaved[foldKey] ?? false)
  const consumeJustSaved = useRunFoldStore((state) => state.consumeJustSaved)
  const [holdOpen, setHoldOpen] = useState<boolean>(justSaved)
  useEffect(() => {
    if (!holdOpen) return
    consumeJustSaved(foldKey)
    const raf = requestAnimationFrame(() => setHoldOpen(false))
    return () => cancelAnimationFrame(raf)
  }, [holdOpen, foldKey, consumeJustSaved])
  const expanded = override ?? (holdOpen || defaultProcessExpanded(summary, hasAnswer))

  const preparingDue = useElapsed(
    live && waiting && preparing ? preparing.since : undefined,
    PREPARING_NOTE_AFTER_MS
  )
  const showPreparing = live && waiting && preparingDue
  // The running time shows from its first full second (re-rendered then):
  // "Thinking for 0 seconds" read like a timer that had not started
  const timeShown = useElapsed(live && !waiting ? startedAt : undefined, 1000)

  const ended: 'canceled' | 'failed' | null = live
    ? null
    : summary.status === 'canceled'
      ? 'canceled'
      : outcome?.kind === 'failed'
        ? 'failed'
        : null
  const statusText =
    ended === 'canceled'
      ? t('process.status.canceled')
      : ended === 'failed'
        ? t('process.status.failed')
        : null
  // Without a duration, how the run ended is the whole header (not
  // "Completed · Stopped")
  let statusInHeader = false

  let headerText: ReactNode
  if (live) {
    // Before the first event the spinner stands alone. Then the time,
    // counted from that event (`startedAt`): "Thinking for" while the
    // turn has only thought,
    // "Working for" from its first tool call on (it never switches back),
    // and for a reply that streams text without thinking.
    const elapsed = Math.max(0, now - (startedAt ?? now))
    const duration = formatTurnDuration(elapsed, t)
    const onlyThinking =
      !steps.some((s) => s.kind === 'tool') && steps.some((s) => s.kind === 'thinking')
    headerText = waiting ? (
      showPreparing && preparing ? (
        <span className="text-muted-foreground" data-preparing-step={preparing.step}>
          {preparingNote(preparing, t)}
        </span>
      ) : null
    ) : (
      <span className="tabular-nums text-muted-foreground">
        {timeShown
          ? onlyThinking
            ? t('process.thinkingFor', { duration })
            : t('process.workingFor', { duration })
          : onlyThinking
            ? t('process.thinkingNow')
            : t('process.workingNow')}
      </span>
    )
  } else {
    // Design §4.3: a turn with tool calls "Worked for X", a thinking-only
    // turn "Thought for X" (both the turn's wall time). Without a usable
    // duration (not timed, or under a second) just "Completed".
    const duration = wallMs !== undefined && wallMs >= 1000 ? formatTurnDuration(wallMs, t) : null
    statusInHeader = duration === null && statusText !== null
    headerText = (
      <span className="tabular-nums text-muted-foreground">
        {duration === null
          ? (statusText ?? t('process.completed'))
          : summary.toolCount > 0
            ? t('process.workedFor', { duration })
            : t('process.thoughtFor', { duration })}
      </span>
    )
  }

  return (
    <div data-run-fold={summary.status} data-process-group={foldKey} className="not-prose">
      <button
        type="button"
        aria-expanded={hasSteps ? expanded : undefined}
        disabled={!hasSteps}
        onClick={() => setExpanded(foldKey, !expanded)}
        className="flex min-h-7 w-full items-center gap-2 py-1 text-left text-sm cursor-pointer disabled:cursor-default"
      >
        {live ? <LiveMark foldKey={foldKey} waiting={waiting} /> : <EndMark ended={ended} />}
        {headerText}
        {/* A run that ended early names it in the footer under the reply;
            the header keeps only the mark, not the same words twice. */}
        {statusText && !statusInHeader && !outcome && (
          <span className="text-muted-foreground">· {statusText}</span>
        )}
        {hasSteps && (
          <span className="text-muted-foreground/60">
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </span>
        )}
      </button>
      <AnimatedCollapse open={expanded && hasSteps}>
        <div className="space-y-1 pb-1">
          {segments.map((segment, index) =>
            segment.kind === 'content' ? (
              <div key={segment.id} className={BODY_TEXT}>
                <MarkdownContent content={segment.content} />
              </div>
            ) : (
              <div key={segment.id}>
                <ClusterLine
                  entries={segment.entries}
                  reviewById={reviewById}
                  live={live}
                  trailing={index === segments.length - 1}
                  expanded={overrides[clusterFoldKey(foldKey, segment.id)] ?? false}
                  onToggle={() => {
                    const key = clusterFoldKey(foldKey, segment.id)
                    setExpanded(key, !(overrides[key] ?? false))
                  }}
                />
                <AnimatedCollapse open={overrides[clusterFoldKey(foldKey, segment.id)] ?? false}>
                  <ClusterEntries entries={segment.entries} reviewById={reviewById} />
                </AnimatedCollapse>
              </div>
            )
          )}
        </div>
      </AnimatedCollapse>
    </div>
  )
}

/**
 * The running turn's mark: the morph spinner (still under reduced motion). Reports whether it is inside the transcript viewport, so the
 * jump-to-latest button can drop its own progress ring meanwhile.
 */
function LiveMark({ foldKey, waiting }: { foldKey: string; waiting: boolean }) {
  const { t } = useTranslation('chat')
  const ref = useRef<HTMLSpanElement>(null)
  const setVisible = useProcessMarkStore((state) => state.setVisible)
  const clear = useProcessMarkStore((state) => state.clear)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(foldKey, entry.isIntersecting),
      { root: el.closest('[data-transcript-scroll]') }
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
      clear(foldKey)
    }
  }, [foldKey, setVisible, clear])
  return (
    <span
      ref={ref}
      role="status"
      aria-label={waiting ? t('process.preparing') : t('process.generating')}
      data-process-mark="running"
      className="flex h-4 w-4 shrink-0 items-center justify-center"
    >
      {/* Still under reduced motion (MorphSpinner handles it) */}
      <MorphSpinner size={16} aria-hidden="true" />
    </span>
  )
}

/** A finished turn's mark: a check, or how it ended early. */
function EndMark({ ended }: { ended: 'canceled' | 'failed' | null }) {
  const Icon = ended === 'failed' ? AlertCircle : ended === 'canceled' ? CircleSlash : Check
  return (
    <span
      aria-hidden="true"
      data-process-mark={ended ?? 'completed'}
      className="flex h-4 w-4 shrink-0 items-center justify-center"
    >
      <Icon
        className={cn(
          'h-3.5 w-3.5',
          ended === 'failed' ? 'text-destructive' : 'text-muted-foreground'
        )}
      />
    </span>
  )
}

interface EntryLabel {
  text: string
  running: boolean
  view?: StepView
}

function entryLabel(
  entry: ClusterEntry,
  reviewById: Map<string, AutoReviewMarker | undefined>,
  t: TFunction
): EntryLabel {
  if (entry.kind === 'thinking') {
    return {
      text: entry.active ? t('process.thinking') : t('process.thought'),
      running: entry.active,
    }
  }
  const view = stepViewFor(entry.toolCall, reviewById.get(entry.id))
  const running = view.status === 'running' || view.status === 'pending'
  return {
    text: t(`process.tool.${view.labelKind}.${running ? 'running' : 'done'}`),
    running,
    view,
  }
}

/**
 * What a tool call acts on, as its row names it: the query, URL (the page
 * title once fetched), path, command, `server/tool` for MCP calls, ...
 */
function toolCallObject(toolCall: AnyToolCall): string | null {
  const parsed = parseToolName(toolCall.tool_name)
  if (parsed.type === 'mcp') {
    return [`${parsed.serverName}/${parsed.toolName}`, getMcpToolInputSummary(toolCall.tool_input)]
      .filter(Boolean)
      .join(' ')
  }
  return getToolInputSummary(parsed.toolName, toolCall.tool_input, toolCall.tool_output)
}

/** The glyph of an entry: the tool's own icon, or the thinking bulb. */
function entryIcon(entry: ClusterEntry, context: ToolIconContext): ToolIconComponent {
  return entry.kind === 'thinking' ? Lightbulb : resolveToolIcon(entry.toolCall, context)
}

/**
 * One line for a run of consecutive tool calls and thinking. Tools run one
 * after another, so while the run is live the line names the first
 * unfinished call ("Running command", then "Searching the web", ...) or
 * "Thinking", led by that step's own icon, with the label shimmer as the
 * only animation. Once nothing in it runs, it takes the first tool call's
 * icon (thinking before it does not count) and reads "Relevant tools have
 * been used" (or "Thought" for a thinking-only line). While a tool call
 * runs, the label is followed by what it acts on, as its row names it.
 */
function ClusterLine({
  entries,
  reviewById,
  live,
  trailing = false,
  expanded,
  onToggle,
}: {
  entries: ClusterEntry[]
  reviewById: Map<string, AutoReviewMarker | undefined>
  live: boolean
  /** The run's last segment: where the model's next step will appear. */
  trailing?: boolean
  expanded: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation('chat')
  const labels = entries.map((entry) => entryLabel(entry, reviewById, t))
  const toolCount = entries.filter((e) => e.kind === 'tool').length
  // The step running now: the first unfinished tool call, else thinking.
  let activeIndex = live ? labels.findIndex((l) => l.running && l.view) : -1
  if (live && activeIndex < 0) activeIndex = labels.findIndex((l) => l.running)
  // A page fetch that just finished at the live end of the run, while the
  // model picks its next step, keeps the line until that step starts: its
  // page title is only known once it has loaded.
  const last = entries.length - 1
  const lastEntry = entries[last]
  if (
    live &&
    trailing &&
    activeIndex < 0 &&
    lastEntry?.kind === 'tool' &&
    lastEntry.toolCall.tool_name === 'web_fetch' &&
    labels[last].view?.status === 'completed'
  ) {
    activeIndex = last
  }
  const active = activeIndex >= 0 ? labels[activeIndex] : undefined
  // While the line runs, the running step's own icon; once it is done, the
  // first tool call's icon (the bulb only for a thinking-only line).
  const firstTool = entries.findIndex((e) => e.kind === 'tool')
  const iconContext = useToolIconContext()
  const Icon = entryIcon(entries[active ? activeIndex : Math.max(firstTool, 0)], iconContext)
  // While the model thinks (and the line is collapsed), its reasoning
  // types out in the rest of the row, after the label: a long think
  // visibly makes progress, and the row's height never changes. Clicking
  // it opens the full text, so screen readers skip this echo.
  const activeEntry = active ? entries[activeIndex] : undefined
  const thought =
    activeEntry?.kind === 'thinking' && !expanded ? flattenThought(activeEntry.content) : null
  // While a tool runs, what it acts on, so the line says more than
  // "Searching the web": the query, the page, the server and tool, ...
  // A done line names none, to stay short.
  const object = activeEntry?.kind === 'tool' ? toolCallObject(activeEntry.toolCall) : null

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      data-process-cluster="true"
      className="group/disclosure -mx-1 flex w-[calc(100%+0.5rem)] min-w-0 items-center gap-1.5 rounded px-1 py-1 text-left text-sm text-muted-foreground hover:bg-muted/40 transition-colors cursor-pointer"
    >
      <Icon className={cn(ICON, 'text-muted-foreground/70')} aria-hidden="true" />
      {/* Label and object differ in size and face: share a baseline, not a center. */}
      <span className="flex min-w-0 items-baseline gap-1.5">
        {active ? (
          <span className={cn('shrink-0', active.running && 'process-shimmer')}>{active.text}</span>
        ) : (
          <span className="truncate">
            {toolCount > 0 ? t('process.toolsUsed') : t('process.thought')}
          </span>
        )}
        {object && (
          <span
            className="min-w-0 truncate font-mono text-xs text-muted-foreground/60"
            data-process-cluster-object="true"
          >
            {object}
          </span>
        )}
      </span>
      {thought !== null && activeEntry && (
        <>
          <span className="shrink-0 text-muted-foreground/50" aria-hidden="true">
            ·
          </span>
          <ThoughtTicker key={activeEntry.id} text={thought} />
        </>
      )}
      <DisclosureChevron expanded={expanded} />
    </button>
  )
}

/**
 * Streaming reasoning as a typewriter that shows only its last line, in
 * the rest of a step line's row: the text types out at a steady pace and
 * wraps normally inside a box one line tall, pinned to the bottom, so the
 * line being typed is the visible one. The browser does the wrapping (word
 * breaks for English, any character for Chinese).
 */
function ThoughtTicker({ text }: { text: string }) {
  const typed = useTypewriter(text)
  return (
    <span
      aria-hidden="true"
      data-thought-preview="true"
      className="flex h-5 min-w-0 flex-1 flex-col justify-end overflow-hidden leading-5 text-muted-foreground/60"
    >
      <span className="block break-words">{typed}</span>
    </span>
  )
}

/** Typing speed while the reveal keeps up with the stream (chars/s). */
const TYPE_CHARS_PER_SECOND = 80
/** A burst is typed out within this many seconds of arriving. */
const TYPE_MAX_LAG_SECONDS = 1.5

/**
 * Reveals streaming text at a steady pace instead of in the bursts it
 * arrives in, so each line visibly fills to its end before the next one
 * starts. Starts with the text already there; reduced motion shows it all.
 */
function useTypewriter(text: string): string {
  const reducedMotion = usePrefersReducedMotion()
  const [shown, setShown] = useState(text.length)
  const position = useRef(text.length)
  const target = text.length
  useEffect(() => {
    if (reducedMotion) return
    if (position.current > target) position.current = target
    if (position.current >= target) return
    // Fixed per update: whatever has arrived is typed out within the lag
    // limit, at no less than the normal speed
    const rate = Math.max(TYPE_CHARS_PER_SECOND, (target - position.current) / TYPE_MAX_LAG_SECONDS)
    let last = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const seconds = Math.max(0, now - last) / 1000
      last = now
      position.current = Math.min(target, position.current + rate * seconds)
      setShown(Math.floor(position.current))
      if (position.current < target) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [target, reducedMotion])
  return reducedMotion ? text : text.slice(0, Math.min(shown, target))
}

/**
 * Disclosure chevron of a line or an entry: pointing down whenever it is
 * expanded; pointing right only while hovered (or focused) when collapsed.
 */
function DisclosureChevron({ expanded, className }: { expanded: boolean; className?: string }) {
  return expanded ? (
    <ChevronDown
      data-chevron="expanded"
      className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground/50', className)}
      aria-hidden="true"
    />
  ) : (
    <ChevronRight
      data-chevron="collapsed"
      className={cn(
        'h-3.5 w-3.5 shrink-0 text-muted-foreground/50 opacity-0 transition-opacity group-hover/disclosure:opacity-100 group-focus-visible/disclosure:opacity-100',
        className
      )}
      aria-hidden="true"
    />
  )
}

function statusIcon(view: StepView, Icon: ToolIconComponent): ReactNode {
  switch (view.status) {
    case 'failed':
      return <XCircle className={cn(ICON, 'text-destructive')} aria-hidden="true" />
    case 'canceled':
      return <Ban className={cn(ICON, 'text-muted-foreground/50')} aria-hidden="true" />
    case 'skipped':
      return <CircleSlash className={cn(ICON, 'text-muted-foreground/50')} aria-hidden="true" />
    case 'blocked':
      return view.review?.kind === 'denied' ? (
        <ShieldX className={cn(ICON, 'text-amber-600 dark:text-amber-400')} aria-hidden="true" />
      ) : (
        <ShieldAlert
          className={cn(ICON, 'text-amber-600 dark:text-amber-400')}
          aria-hidden="true"
        />
      )
    // A running step shows its own glyph (the search engine for a search,
    // the site for a fetch); the present-tense label already says it runs.
    case 'pending':
    case 'running':
    case 'completed':
      return <Icon className={cn(ICON, 'text-muted-foreground/70')} aria-hidden="true" />
  }
}

/** The full detail of one entry: tool I/O with the existing renderers and
 * the auto-review card, or the whole thinking text. */
function EntryDetail({ entry }: { entry: ClusterEntry }) {
  return entry.kind === 'thinking' ? (
    <div className="max-h-96 overflow-y-auto rounded border border-muted/50 bg-muted/20 px-2.5 py-2 text-xs leading-relaxed text-foreground/70">
      <MarkdownContent content={entry.content} className="text-xs" />
    </div>
  ) : (
    <ToolCallPreview
      {...('order' in entry.toolCall
        ? { streamingToolCall: entry.toolCall }
        : { toolCall: entry.toolCall })}
      isStreaming={entry.streaming}
      bodyOnly
    />
  )
}

/**
 * What a line expands to, right below it in the chat. A line with a single
 * tool call or thought shows that entry's detail directly (one level); a
 * longer line lists its entries, each expanding in place to its detail.
 */
function ClusterEntries({
  entries,
  reviewById,
}: {
  entries: ClusterEntry[]
  reviewById: Map<string, AutoReviewMarker | undefined>
}) {
  const { t } = useTranslation('chat')
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  if (entries.length === 1) {
    // Left-aligned with the line title.
    return (
      <div className="pb-1" data-process-entry-detail={entries[0].id}>
        <EntryDetail entry={entries[0]} />
      </div>
    )
  }

  return (
    <ul className="space-y-0.5 pb-1" aria-label={t('process.entries')}>
      {entries.map((entry) => {
        const expanded = open.has(entry.id)
        return (
          <li key={entry.id}>
            <EntryRow
              entry={entry}
              review={reviewById.get(entry.id)}
              expanded={expanded}
              onToggle={() => toggle(entry.id)}
            />
            <AnimatedCollapse open={expanded}>
              {/* Left-aligned with the rows and the line title. */}
              <div className="pb-2 pt-0.5">
                <EntryDetail entry={entry} />
              </div>
            </AnimatedCollapse>
          </li>
        )
      })}
    </ul>
  )
}

/** One entry in a line's list: icon, tense label, object, status. */
function EntryRow({
  entry,
  review,
  expanded,
  onToggle,
}: {
  entry: ClusterEntry
  review: AutoReviewMarker | undefined
  expanded: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation('chat')
  const iconContext = useToolIconContext()
  // Same left edge as the line title: icons and text line up.
  const rowClass =
    'group/disclosure -mx-1 flex w-[calc(100%+0.5rem)] min-w-0 items-center gap-1.5 rounded px-1 py-1.5 text-left text-xs hover:bg-muted/40 transition-colors cursor-pointer'

  if (entry.kind === 'thinking') {
    const preview = entry.content.trim().split('\n')[0] ?? ''
    return (
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={rowClass}
        data-process-step={entry.id}
      >
        <Lightbulb className={cn(ICON, 'text-muted-foreground/70')} aria-hidden="true" />
        <span className="shrink-0 text-foreground/80">
          {entry.active ? t('process.thinking') : t('process.thought')}
        </span>
        {preview && <span className="truncate text-muted-foreground/60">{preview}</span>}
        <DisclosureChevron expanded={expanded} className="ml-auto" />
      </button>
    )
  }

  const toolCall = entry.toolCall
  const view = stepViewFor(toolCall, review)
  const isRunning = view.status === 'running' || view.status === 'pending'
  const label = t(`process.tool.${view.labelKind}.${isRunning ? 'running' : 'done'}`)
  const object = toolCallObject(toolCall)
  const duration =
    !isRunning && 'duration_ms' in toolCall ? formatDuration(toolCall.duration_ms) : null
  const showStatus =
    view.status === 'failed' || view.status === 'blocked' || view.status === 'canceled'

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className={rowClass}
      data-process-step={entry.id}
    >
      {statusIcon(view, resolveToolIcon(toolCall, iconContext))}
      {/* The call executing now shimmers, as on the line; queued ones do not */}
      <span
        className={cn(
          'shrink-0 text-foreground/80',
          view.status === 'running' && 'process-shimmer'
        )}
      >
        {label}
      </span>
      {object && <span className="truncate font-mono text-muted-foreground/60">{object}</span>}
      {review?.kind === 'allowed' && (
        <ShieldCheck
          className={cn(ICON, 'text-muted-foreground/50')}
          aria-label={t('process.autoApproved')}
        />
      )}
      <span className="ml-auto flex shrink-0 items-center gap-2">
        {showStatus && (
          <span
            className={cn(
              view.status === 'failed'
                ? 'text-destructive'
                : view.status === 'blocked'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-muted-foreground/60'
            )}
          >
            {t(`process.stepStatus.${view.status}`)}
          </span>
        )}
        {duration && <span className="text-muted-foreground/40">{duration}</span>}
        <DisclosureChevron expanded={expanded} />
      </span>
    </button>
  )
}
