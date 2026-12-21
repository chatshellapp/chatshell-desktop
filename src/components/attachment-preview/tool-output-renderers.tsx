import { useMemo, useState } from 'react'
import { ExternalLink, Copy, Check, Globe } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import Ansi from 'ansi-to-react'
import { MarkdownContent } from '@/components/markdown-content'
import { SiteIcon } from '@/components/site-icon'
import { fetchOutputTitle } from '@/lib/site-icon'
import { getDomain } from './utils'
import { useTranslation } from 'react-i18next'
import i18n from '@/lib/i18n'
import { DiffView } from './diff-view'
import {
  parseReadOutput,
  isReadGap,
  countGrepMatches,
  grepFilePaths,
  parseWebSearchOutput,
  type WebSearchResultItem,
} from '@/lib/tool-output-parse'

function useCopyButton(text: string) {
  const [copied, setCopied] = useState(false)
  const handleCopy = () => {
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return { copied, handleCopy }
}

export function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation('tools')
  const { copied, handleCopy } = useCopyButton(text)
  return (
    <button
      onClick={(e) => {
        e.stopPropagation()
        handleCopy()
      }}
      className="p-1 rounded hover:bg-muted/50 text-muted-foreground/50 hover:text-muted-foreground transition-colors"
      title={t('copyButton.copy')}
    >
      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
    </button>
  )
}

// --- Input summary extraction ---

function extractCommandNames(command: string): string {
  let stripped = command.replace(/<<-?\s*'?\w+'?[\s\S]*/, '')

  // Neutralize quoted string contents so we don't split on ; | && inside them
  stripped = stripped.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'[^']*'/g, "''")
  stripped = stripped.replace(/`[^`]*`/g, '``')

  // Neutralize array assignments: VAR=( ... ) → VAR=()
  stripped = stripped.replace(/=\([^)]*\)/g, '=()')

  const SHELL_KEYWORDS = new Set([
    'do',
    'done',
    'then',
    'else',
    'elif',
    'fi',
    'esac',
    'in',
    'function',
    'time',
    'coproc',
    'if',
  ])
  const LOOP_HEADERS = new Set(['for', 'while', 'until', 'case', 'select'])

  const names = stripped
    .split(/\s*(?:&&|\|\||[|;])\s*/)
    .map((segment) => {
      const trimmed = segment.trim()
      if (!trimmed) return null
      const parts = trimmed.split(/\s+/)
      for (const part of parts) {
        if (part.includes('=') || part === 'sudo' || part === 'env') continue
        if (part === '>' || part === '>>' || part === '<' || part === '2>') return null
        if (LOOP_HEADERS.has(part)) return null
        if (SHELL_KEYWORDS.has(part)) continue
        if (/^["'`()[\]{}$\\-]/.test(part)) continue
        if (/^\d/.test(part)) continue
        return part.replace(/^.*\//, '')
      }
      return null
    })
    .filter((n): n is string => n !== null)

  const deduped = names.filter((n, i) => i === 0 || n !== names[i - 1])
  return deduped.join(', ')
}

function fileNameFromPath(path: string): string {
  const parts = path.split('/')
  return parts[parts.length - 1] || path
}

/**
 * The object a tool call's row names. A web fetch names the page by its
 * title once the output arrives (the domain until then).
 */
export function getToolInputSummary(
  toolName: string,
  toolInput?: string,
  toolOutput?: string
): string | null {
  if (!toolInput) return null
  try {
    const parsed = JSON.parse(toolInput)
    switch (toolName) {
      case 'read':
        return parsed.path ? fileNameFromPath(parsed.path) : null
      case 'edit':
      case 'write':
        return parsed.path ? fileNameFromPath(parsed.path) : null
      case 'skill':
        return parsed.name ?? null
      case 'mcp_schema':
      case 'mcp_tool_use':
        return parsed.server && parsed.tool ? `${parsed.server}/${parsed.tool}` : null
      case 'mcp_resource_read':
        return parsed.uri ? (parsed.server ? `${parsed.server} ${parsed.uri}` : parsed.uri) : null
      case 'bash':
        return parsed.description || (parsed.command ? extractCommandNames(parsed.command) : null)
      case 'kill_shell':
        return i18n.t('toolInput.killShellSummary', { ns: 'tools' })
      case 'ask_user':
        return Array.isArray(parsed.questions)
          ? i18n.t('toolInput.askUserSummary', { ns: 'tools', count: parsed.questions.length })
          : null
      case 'web_search':
        return parsed.query || null
      case 'web_fetch':
        return fetchOutputTitle(toolOutput) ?? (parsed.url ? getDomain(parsed.url) : null)
      case 'glob':
        return parsed.pattern || null
      case 'grep':
        return parsed.pattern ?? null
      default:
        return null
    }
  } catch {
    return null
  }
}

const WELL_KNOWN_PARAMS = ['query', 'path', 'url', 'input', 'prompt', 'command', 'name', 'message']

function truncateSummary(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) + '\u2026' : s
}

export function getMcpToolInputSummary(toolInput?: string): string | null {
  if (!toolInput) return null
  try {
    const parsed = JSON.parse(toolInput)
    if (typeof parsed !== 'object' || parsed === null) return null

    for (const key of WELL_KNOWN_PARAMS) {
      if (typeof parsed[key] === 'string' && parsed[key].length > 0) {
        return truncateSummary(parsed[key], 80)
      }
    }

    let best: string | null = null
    for (const value of Object.values(parsed)) {
      if (typeof value === 'string' && value.length > 0 && value.length <= 120) {
        if (best === null || value.length > best.length) {
          best = value
        }
      }
    }
    return best ? truncateSummary(best, 80) : null
  } catch {
    return null
  }
}

// --- Duration formatting ---

/** "350ms" / "1.2s". A missing or 0 duration means "not measured" (older
 * iOS builds stored 0 as a placeholder): no text rather than "0ms". */
export function formatDuration(ms?: number | null): string | null {
  if (ms == null || ms <= 0) return null
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

// --- Tool-specific output renderers ---

interface ToolOutputProps {
  toolInput?: string
  toolOutput?: string
}

export function WebSearchOutput({ toolInput, toolOutput }: ToolOutputProps) {
  const { t } = useTranslation('tools')
  const query = safeParseField(toolInput, 'query') || ''
  const output = toolOutput || ''
  const parsed = useMemo(() => parseWebSearchOutput(output), [output])

  return (
    <div className="space-y-1">
      {query && (
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span className="text-xs text-muted-foreground/50 truncate">"{query}"</span>
          {output && <CopyButton text={output} />}
        </div>
      )}
      {parsed ? (
        <div className="max-h-60 overflow-y-auto rounded bg-muted/30 p-2 space-y-2">
          {parsed.note && <div className="text-xs text-muted-foreground/70">{parsed.note}</div>}
          {parsed.results.length === 0 ? (
            <div className="text-xs text-muted-foreground/70">{t('webSearch.noResults')}</div>
          ) : (
            parsed.results.map((result, index) => (
              <WebSearchResultRow
                key={`${index}-${result.url}`}
                index={index + 1}
                result={result}
              />
            ))
          )}
        </div>
      ) : (
        output && (
          // Older conversations stored the results as markdown.
          <div className="max-h-60 overflow-y-auto rounded bg-muted/30 p-2">
            <MarkdownContent content={output} flat className="text-xs text-foreground/80" />
          </div>
        )
      )}
    </div>
  )
}

function WebSearchResultRow({ index, result }: { index: number; result: WebSearchResultItem }) {
  const title = result.title || result.url
  return (
    <div className="min-w-0 text-xs">
      <button
        onClick={(e) => {
          e.stopPropagation()
          if (result.url) openUrl(result.url)
        }}
        className="flex items-center gap-1.5 min-w-0 text-left font-medium text-foreground/90 hover:underline"
      >
        <span className="flex-shrink-0 font-mono text-muted-foreground/70">{index}.</span>
        <SiteIcon
          url={result.url}
          fallback={Globe}
          className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground/70"
        />
        <span className="min-w-0">{title}</span>
      </button>
      {result.snippet && <div className="text-foreground/70 line-clamp-3">{result.snippet}</div>}
      {result.url && (
        <div className="text-muted-foreground/50 font-mono truncate">{result.url}</div>
      )}
    </div>
  )
}

export function WebFetchOutput({ toolInput, toolOutput }: ToolOutputProps) {
  const { t } = useTranslation('tools')
  const url = safeParseField(toolInput, 'url')
  const title = fetchOutputTitle(toolOutput)

  return (
    <div className="space-y-1">
      {url && (
        <div className="flex items-center gap-2 min-w-0">
          <SiteIcon
            url={url}
            fallback={Globe}
            className="h-3.5 w-3.5 text-muted-foreground/50 flex-shrink-0"
          />
          <span className="flex-1 min-w-0 truncate text-xs">
            {title && <span className="text-foreground/80">{title} </span>}
            <span className="text-muted-foreground/50 font-mono">{url}</span>
          </span>
          <button
            onClick={(e) => {
              e.stopPropagation()
              openUrl(url)
            }}
            className="p-1 rounded hover:bg-muted/50 text-muted-foreground/50 hover:text-muted-foreground transition-colors flex-shrink-0"
            title={t('webFetch.openInBrowser')}
          >
            <ExternalLink className="h-3 w-3" />
          </button>
          {toolOutput && <CopyButton text={toolOutput} />}
        </div>
      )}
      {toolOutput && (
        <div className="max-h-60 overflow-y-auto rounded bg-muted/30 p-2">
          <MarkdownContent content={toolOutput} flat className="text-xs text-foreground/80" />
        </div>
      )}
    </div>
  )
}

export function ReadOutput({ toolInput, toolOutput }: ToolOutputProps) {
  const path = safeParseField(toolInput, 'path') || ''
  const output = toolOutput || ''

  const parsed = useMemo(() => parseReadOutput(output), [output])
  const numberedCount = parsed.lines.filter((l) => l.n !== null).length
  // The backend prefixes every line of a text read with "N\t"; anything else
  // (images, notes, unprefixed text) keeps the generic pre fallback.
  const hasRealLineNumbers = parsed.lines.length > 0 && numberedCount === parsed.lines.length

  const maxLineNo = parsed.lines.reduce((max, l) => Math.max(max, l.n ?? 0), 0)
  const gutterWidth = `${Math.max(2, String(maxLineNo).length)}ch`

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="text-xs text-muted-foreground/50 font-mono truncate">{path}</span>
        {output && <CopyButton text={parsed.lines.map((l) => l.text).join('\n')} />}
      </div>
      {hasRealLineNumbers ? (
        <div className="rounded border border-muted/50 overflow-hidden font-mono text-xs">
          <div className="overflow-x-auto max-h-60 overflow-y-auto" data-testid="read-gutter">
            <div className="w-max min-w-full">
              {parsed.lines.map((line, i) => {
                const prev = parsed.lines[i - 1]
                const gapBefore = prev ? isReadGap(prev, line) : false
                return (
                  <div key={i}>
                    {gapBefore && (
                      <div
                        className="text-muted-foreground/40 select-none px-2"
                        data-testid="read-gap"
                      >
                        …
                      </div>
                    )}
                    <div className="flex items-start hover:bg-muted/30">
                      <span
                        className="flex-shrink-0 text-right text-muted-foreground/40 select-none px-1"
                        style={{ width: gutterWidth }}
                      >
                        {line.n ?? ''}
                      </span>
                      <span className="flex-1 whitespace-pre pr-3 text-foreground/80">
                        {line.text || ' '}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
          {parsed.footer && (
            <div className="px-2 py-1 bg-muted/30 text-muted-foreground/50 border-t border-muted/40">
              {parsed.footer}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded border border-muted/50 overflow-hidden font-mono text-xs">
          <pre className="overflow-x-auto max-h-60 overflow-y-auto p-2 text-foreground/80 whitespace-pre-wrap break-words">
            {output}
          </pre>
        </div>
      )}
    </div>
  )
}

export function BashOutput({ toolInput, toolOutput }: ToolOutputProps) {
  const { t } = useTranslation('tools')
  const command = safeParseField(toolInput, 'command') || ''
  const output = toolOutput || ''

  // Parse exit code if present: "[exit code: N]\n..."
  let exitCode: number | null = null
  let cleanOutput = output
  const exitMatch = output.match(/^\[exit code: (\d+)\]\n?/)
  if (exitMatch) {
    exitCode = parseInt(exitMatch[1], 10)
    cleanOutput = output.slice(exitMatch[0].length)
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-end gap-2">
        {exitCode !== null && exitCode !== 0 && (
          <span className="text-xs text-red-400/80 flex-shrink-0 mr-auto">
            {t('bashOutput.exitCode', { exitCode })}
          </span>
        )}
        {cleanOutput && <CopyButton text={cleanOutput} />}
      </div>
      <div className="rounded bg-zinc-900 dark:bg-zinc-950 max-h-60 overflow-y-auto p-2.5">
        {command && (
          <div className="text-xs font-mono text-green-400/80 mb-1.5 break-all">$ {command}</div>
        )}
        {cleanOutput && (
          <pre
            className="text-xs font-mono text-zinc-300 whitespace-pre-wrap break-all leading-relaxed"
            data-testid="bash-output"
          >
            <Ansi>{cleanOutput}</Ansi>
          </pre>
        )}
      </div>
    </div>
  )
}

export function EditOutput({ toolInput, toolOutput }: ToolOutputProps) {
  // Caption: backend success line ("Successfully replaced N occurrence(s) in ..."
  // / "Applied N edits to ...")
  const caption = toolOutput?.split('\n')[0] || ''
  const batchItems = useMemo(() => {
    if (!toolInput) return []
    try {
      const input = JSON.parse(toolInput) as {
        edits?: Array<{ old_string?: unknown; new_string?: unknown }>
      }
      if (!Array.isArray(input.edits)) return []
      return input.edits.filter(
        (item): item is { old_string: string; new_string: string } =>
          !!item &&
          typeof item === 'object' &&
          typeof item.old_string === 'string' &&
          typeof item.new_string === 'string'
      )
    } catch {
      return []
    }
  }, [toolInput])

  if (batchItems.length > 0) {
    return (
      <div className="space-y-2">
        {caption && (
          <div className="flex items-center justify-between gap-2 min-w-0">
            <span className="text-xs text-muted-foreground/50 truncate">{caption}</span>
          </div>
        )}
        {batchItems.map((item, index) => (
          <div key={index} className="space-y-1">
            <div className="text-xs text-muted-foreground/50">edit {index + 1}</div>
            <DiffView oldText={item.old_string} newText={item.new_string} />
          </div>
        ))}
      </div>
    )
  }

  const oldStr = safeParseField(toolInput, 'old_string') ?? ''
  const newStr = safeParseField(toolInput, 'new_string') ?? ''

  return (
    <div className="space-y-1">
      {caption && (
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span className="text-xs text-muted-foreground/50 truncate">{caption}</span>
          {newStr && <CopyButton text={newStr} />}
        </div>
      )}
      <DiffView oldText={oldStr} newText={newStr} />
    </div>
  )
}

export function WriteOutput({ toolInput, toolOutput }: ToolOutputProps) {
  const content = safeParseField(toolInput, 'content') ?? ''
  // Caption: backend success line ("Created/Wrote <path> (N lines, M bytes)")
  const caption = toolOutput?.split('\n')[0] || ''

  return (
    <div className="space-y-1">
      {caption && (
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span className="text-xs text-muted-foreground/50 truncate">{caption}</span>
          {content && <CopyButton text={content} />}
        </div>
      )}
      <DiffView oldText="" newText={content} />
    </div>
  )
}

export function SimpleTextOutput({ toolOutput }: ToolOutputProps) {
  if (!toolOutput) return null
  return <p className="text-xs text-muted-foreground/70 leading-relaxed">{toolOutput}</p>
}

type AskUserResultStatus = 'answered' | 'discuss' | 'declined' | 'cancelled'

export interface AskUserResultEntry {
  id: string
  question: string
  selected?: string[]
  free_text?: string
  note?: string
  skipped?: boolean
}

/** Parse an `ask_user` tool result: an instruction line, then JSON. */
export function parseAskUserOutput(
  output: string
): { status: AskUserResultStatus; answers: AskUserResultEntry[] } | null {
  const lines = output.trim().split('\n')
  try {
    const body = JSON.parse(lines[lines.length - 1])
    if (!body || typeof body.status !== 'string') return null
    return {
      status: body.status as AskUserResultStatus,
      answers: Array.isArray(body.answers) ? body.answers : [],
    }
  } catch {
    return null
  }
}

/** The question texts from an `ask_user` tool input, in order. */
export function parseAskUserQuestions(input: string | undefined): string[] {
  if (!input) return []
  try {
    const parsed = JSON.parse(input)
    if (!Array.isArray(parsed?.questions)) return []
    return parsed.questions
      .map((q: { question?: unknown }) => (typeof q?.question === 'string' ? q.question : ''))
      .filter(Boolean)
  } catch {
    return []
  }
}

function AskUserQuestionList({ questions }: { questions: string[] }) {
  if (questions.length === 0) return null
  return (
    <ul className="space-y-1">
      {questions.map((question, i) => (
        <li key={i} className="text-muted-foreground whitespace-pre-wrap">
          {question}
        </li>
      ))}
    </ul>
  )
}

export function AskUserOutput({ toolInput, toolOutput }: ToolOutputProps) {
  const { t } = useTranslation('tools')
  const parsed = useMemo(() => (toolOutput ? parseAskUserOutput(toolOutput) : null), [toolOutput])
  const questions = useMemo(() => parseAskUserQuestions(toolInput), [toolInput])
  // Still waiting on the user: show what was asked.
  if (!toolOutput) {
    return (
      <div className="text-xs">
        <AskUserQuestionList questions={questions} />
      </div>
    )
  }
  if (!parsed) return <SimpleTextOutput toolOutput={toolOutput} />
  return (
    <div className="space-y-2 text-xs">
      {parsed.status !== 'answered' && (
        <p className="text-muted-foreground/70">{t(`askUserOutput.${parsed.status}`)}</p>
      )}
      {parsed.answers.length === 0 && <AskUserQuestionList questions={questions} />}
      {parsed.answers.map((answer) => (
        <div key={answer.id} className="space-y-0.5">
          <p className="text-muted-foreground">{answer.question}</p>
          {answer.skipped ? (
            <p className="text-muted-foreground/60 italic">{t('askUserOutput.skipped')}</p>
          ) : (
            <p className="font-medium whitespace-pre-wrap">
              {[...(answer.selected ?? []), answer.free_text].filter(Boolean).join(', ')}
            </p>
          )}
          {answer.note && (
            <p className="text-muted-foreground/70 whitespace-pre-wrap">
              {t('askUserOutput.note', { note: answer.note })}
            </p>
          )}
        </div>
      ))}
    </div>
  )
}

export function GrepOutput({ toolOutput }: ToolOutputProps) {
  const { t } = useTranslation('tools')
  const output = toolOutput || ''

  const matchCount = useMemo(() => (output ? countGrepMatches(output) : 0), [output])
  const fileCount = useMemo(() => (output ? grepFilePaths(output).length : 0), [output])

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="text-xs text-muted-foreground/50 font-mono truncate">
          {matchCount} {matchCount === 1 ? t('grepOutput.match') : t('grepOutput.matches')} ·{' '}
          {fileCount} {fileCount === 1 ? t('grepOutput.file') : t('grepOutput.files')}
        </span>
        {output && <CopyButton text={output} />}
      </div>
      <pre className="text-xs text-foreground/80 leading-relaxed bg-muted/30 rounded p-2 overflow-x-auto max-h-60 overflow-y-auto font-mono">
        {output}
      </pre>
    </div>
  )
}

export function GlobOutput({ toolOutput }: ToolOutputProps) {
  const { t } = useTranslation('tools')
  const output = toolOutput || ''
  const files = output.split('\n').filter(Boolean)
  const fileCount = files.length

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="text-xs text-muted-foreground/50">
          {fileCount} {fileCount === 1 ? t('globOutput.file') : t('globOutput.files')}
        </span>
        {output && <CopyButton text={output} />}
      </div>
      <pre className="text-xs text-foreground/70 leading-relaxed bg-muted/30 rounded p-2 overflow-x-auto max-h-60 overflow-y-auto font-mono">
        {output}
      </pre>
    </div>
  )
}

/**
 * Normalize SKILL.md so that YAML frontmatter (between ---) is rendered as a markdown
 * code block instead of raw lines. This way the full document is still one markdown
 * stream: metadata appears as ```yaml ... ``` and the rest renders normally.
 */
function normalizeSkillMarkdown(content: string): string {
  const trimmed = content.trimStart()
  if (!trimmed.startsWith('---')) {
    return content
  }
  const afterOpening = trimmed.slice(3)
  const endIdx = afterOpening.indexOf('\n---')
  if (endIdx === -1) {
    return content
  }
  const frontmatter = afterOpening.slice(0, endIdx).trim()
  const body = afterOpening.slice(endIdx + 4).trim()
  const codeBlock = '```yaml\n' + frontmatter + '\n```\n\n'
  return codeBlock + body
}

function stripXmlWrapper(content: string, tag: string): string {
  const openRe = new RegExp(`^<${tag}\\b[^>]*>\\n?`)
  const closeRe = new RegExp(`\\n?</${tag}>$`)
  return content.replace(openRe, '').replace(closeRe, '')
}

function stripXmlBlock(content: string, tag: string): string {
  return content.replace(new RegExp(`\\n?<${tag}>[\\s\\S]*?<\\/${tag}>`, 'g'), '')
}

export function SkillOutput({ toolInput, toolOutput }: ToolOutputProps) {
  const name = safeParseField(toolInput, 'name') || ''
  const raw = toolOutput || ''
  const unwrapped = stripXmlWrapper(raw, 'skill_content')
  const stripped = unwrapped ? stripXmlBlock(unwrapped, 'skill_resources') : unwrapped
  const content = stripped ? normalizeSkillMarkdown(stripped) : ''

  return (
    <div className="space-y-1">
      {name && (
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span className="text-xs text-muted-foreground/50 truncate min-w-0">{name}</span>
          {raw && <CopyButton text={stripped} />}
        </div>
      )}
      {content && (
        <div className="max-h-60 overflow-y-auto rounded bg-muted/30 p-2">
          <MarkdownContent content={content} flat className="text-xs text-foreground/80" />
        </div>
      )}
    </div>
  )
}

export function McpSchemaOutput({ toolInput, toolOutput }: ToolOutputProps) {
  const server = safeParseField(toolInput, 'server') || ''
  const tool = safeParseField(toolInput, 'tool') || ''
  const label = server && tool ? `${server}/${tool}` : ''
  const raw = toolOutput || ''
  const unwrapped = stripXmlWrapper(raw, 'mcp_schema')

  if (!unwrapped) return null

  const pretty = useMemo(() => {
    try {
      return JSON.stringify(JSON.parse(unwrapped), null, 2)
    } catch {
      return unwrapped
    }
  }, [unwrapped])

  return (
    <div className="space-y-1">
      {label && (
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span className="text-xs text-muted-foreground/50 truncate min-w-0">{label}</span>
          {raw && <CopyButton text={unwrapped} />}
        </div>
      )}
      <div className="rounded border border-muted/50 overflow-hidden font-mono text-xs">
        <pre className="overflow-x-auto max-h-60 overflow-y-auto p-2 text-foreground/80 whitespace-pre">
          {pretty}
        </pre>
      </div>
    </div>
  )
}

export function McpToolOutput({ toolInput, toolOutput }: ToolOutputProps) {
  const { t } = useTranslation('tools')
  const args = useMemo(() => {
    if (!toolInput) return null
    try {
      const parsed = JSON.parse(toolInput)
      if (typeof parsed !== 'object' || parsed === null) return null
      return parsed as Record<string, unknown>
    } catch {
      return null
    }
  }, [toolInput])
  const output = toolOutput || ''
  const hasArgs = args && Object.keys(args).length > 0
  const hasOutput = output.length > 0
  const entries = hasArgs ? Object.entries(args!) : []

  if (!hasArgs && !hasOutput)
    return (
      <p className="text-xs text-muted-foreground/50 italic">
        {t('toolCallPreview.waitingForResult')}
      </p>
    )

  return (
    <div className="space-y-1">
      {hasArgs && (
        <div>
          <div className="flex items-center justify-between gap-2 min-w-0">
            <span className="text-xs text-muted-foreground/50 truncate">arguments</span>
            {toolInput && <CopyButton text={JSON.stringify(args, null, 2)} />}
          </div>
          <div className="rounded border border-muted/50 overflow-hidden font-mono text-xs">
            <div className="grid grid-cols-[auto_auto_1fr] gap-x-1 overflow-x-auto max-h-40 overflow-y-auto">
              {entries.map(([key, value]) => (
                <div key={key} className="contents group">
                  <span className="text-muted-foreground/25 select-none px-2 py-0.5 text-right group-hover:bg-muted/30">
                    -
                  </span>
                  <span className="text-muted-foreground/60 select-none py-0.5 group-hover:bg-muted/30">
                    {key}
                  </span>
                  <span className="text-foreground/80 whitespace-pre-wrap break-all px-2 py-0.5 group-hover:bg-muted/30">
                    {typeof value === 'string' ? value : JSON.stringify(value)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {hasOutput && (
        <div>
          <div className="flex items-center justify-between gap-2 min-w-0">
            <span className="text-xs text-muted-foreground/50 truncate">result</span>
            <CopyButton text={output} />
          </div>
          <pre className="text-xs text-foreground/80 leading-relaxed bg-muted/30 rounded p-2 overflow-x-auto max-h-60 overflow-y-auto whitespace-pre-wrap break-words">
            {output}
          </pre>
        </div>
      )}
    </div>
  )
}

// --- Dispatcher ---

export function ToolOutputRenderer({
  toolName,
  toolInput,
  toolOutput,
}: {
  toolName: string
  toolInput?: string
  toolOutput?: string
}) {
  switch (toolName) {
    case 'web_search':
      return <WebSearchOutput toolInput={toolInput} toolOutput={toolOutput} />
    case 'web_fetch':
      return <WebFetchOutput toolInput={toolInput} toolOutput={toolOutput} />
    case 'read':
      return <ReadOutput toolInput={toolInput} toolOutput={toolOutput} />
    case 'skill':
      return <SkillOutput toolInput={toolInput} toolOutput={toolOutput} />
    case 'mcp_schema':
      return <McpSchemaOutput toolInput={toolInput} toolOutput={toolOutput} />
    case 'bash':
      return <BashOutput toolInput={toolInput} toolOutput={toolOutput} />
    case 'kill_shell':
      return <SimpleTextOutput toolOutput={toolOutput} />
    case 'ask_user':
      return <AskUserOutput toolInput={toolInput} toolOutput={toolOutput} />
    case 'edit':
      return <EditOutput toolInput={toolInput} toolOutput={toolOutput} />
    case 'write':
      return <WriteOutput toolInput={toolInput} toolOutput={toolOutput} />
    case 'grep':
      return <GrepOutput toolOutput={toolOutput} />
    case 'glob':
      return <GlobOutput toolOutput={toolOutput} />
    default:
      return null
  }
}

// --- Helpers ---

function safeParseField(json: string | undefined, field: string): string | null {
  if (!json) return null
  try {
    return JSON.parse(json)[field] ?? null
  } catch {
    return null
  }
}
