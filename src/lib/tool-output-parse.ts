/**
 * Parsers for built-in tool output text (see src-tauri/src/llm/tools/*).
 * Kept pure so both collapsed-header summaries and expanded renderers
 * share one interpretation of the backend formats.
 */

export interface ReadLine {
  /** Real file line number, null when the backend emitted no prefix */
  n: number | null
  text: string
}

export interface ParsedReadOutput {
  lines: ReadLine[]
  /** Trailing "... (N more lines, M total)" note emitted by the backend */
  footer: string | null
}

// read.rs emits "{:>6}\t{content}" per line (right-aligned number + TAB).
const READ_LINE_PREFIX = /^\s*(\d+)\t/

/**
 * Parse read tool output: split line-number prefixes into real file line
 * numbers, extract the trailing truncation footer, and detect non-contiguous
 * ranges (gap between consecutive numbers) so the renderer can draw "…" rows.
 */
export function parseReadOutput(output: string): ParsedReadOutput {
  const lines: ReadLine[] = []
  let footer: string | null = null

  const rawLines = output.replace(/\n$/, '').split('\n')
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i]
    // The footer is a bare note line at the end, preceded by a blank separator
    if (i === rawLines.length - 1 && /^\s*\.\.\. \(/.test(raw)) {
      footer = raw.trim()
      while (
        lines.length > 0 &&
        lines[lines.length - 1].text === '' &&
        lines[lines.length - 1].n === null
      ) {
        lines.pop()
      }
      continue
    }
    // Skip snapshot header lines: [path#XXXX] emitted by the backend
    if (/^\[.+#[0-9A-Fa-f]{4}\]$/.test(raw.trim())) continue
    const match = raw.match(READ_LINE_PREFIX)
    if (match) {
      lines.push({
        n: parseInt(match[1], 10),
        text: raw.slice(match[0].length).replace(/^\s+/, ''),
      })
    } else {
      lines.push({ n: null, text: raw })
    }
  }

  return { lines, footer }
}

/** True when the numbered lines jump (e.g. offset reads), meaning a gap row belongs between a and b */
export function isReadGap(a: ReadLine, b: ReadLine): boolean {
  return a.n !== null && b.n !== null && b.n > a.n + 1
}

/**
 * Count grep matches: match lines look like "path:12:content" (or
 * "path:12-content" for a -A/-B/-C context flag); context lines look like
 * "path-12-content" / "path-12:content". Only true match lines count.
 */
export function countGrepMatches(output: string): number {
  let count = 0
  for (const line of output.split('\n')) {
    if (line === '--' || line === '') continue
    if (/^.+:\d+:/.test(line) || /^[^:\s]+-\d+:/.test(line)) count++
    // count mode emits "path:N" per file; N is the per-file match count
    else if (/^[^:\s]+:\d+$/.test(line)) count += parseInt(line.split(':').pop() ?? '0', 10)
  }
  return count
}

/**
 * Unique file paths referenced by grep output, in first-seen order.
 * Handles content mode ("path:12:content"), count mode ("path:N"), and
 * files_with_matches mode (one bare path per line).
 */
export function grepFilePaths(output: string): string[] {
  const paths: string[] = []
  const seen = new Set<string>()
  for (const line of output.split('\n')) {
    if (line === '--' || line === '') continue
    const match = line.match(/^([^:\s]+)(?:[:-]\d+)?[:-]/)
    const path = match ? match[1] : looksLikeBarePath(line) ? line : null
    if (path && !seen.has(path)) {
      seen.add(path)
      paths.push(path)
    }
  }
  return paths
}

// files_with_matches mode prints one path per line with no separator; accept
// whitespace-free lines that carry a path shape (slash or extension dot).
function looksLikeBarePath(line: string): boolean {
  return !/\s/.test(line) && (line.includes('/') || /\.[A-Za-z0-9]+$/.test(line))
}

export interface WebSearchResultItem {
  title: string
  url: string
  snippet: string
}

export interface ParsedWebSearchOutput {
  query: string
  /** The engine that served the results */
  engine: string
  /** Which engines failed before it, when any did */
  note: string | null
  results: WebSearchResultItem[]
}

/**
 * Parse the JSON `web_search` writes (chatshell-agent core
 * `tools::web::SearchOutput`). Returns null for anything else, such as the
 * markdown older conversations stored, which renders as markdown instead.
 */
export function parseWebSearchOutput(output: string): ParsedWebSearchOutput | null {
  let value: unknown
  try {
    value = JSON.parse(output)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  if (!Array.isArray(record.results)) return null
  const text = (field: unknown) => (typeof field === 'string' ? field : '')
  return {
    query: text(record.query),
    engine: text(record.engine),
    note: typeof record.note === 'string' ? record.note : null,
    results: record.results
      .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
      .map((item) => ({
        title: text(item.title),
        url: text(item.url),
        snippet: text(item.snippet),
      })),
  }
}
