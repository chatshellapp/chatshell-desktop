/**
 * Inline citations for web results, mirroring chatshell-agent core
 * `citations`: `web_search` results and `web_fetch` pages carry an id, the
 * model writes `[cite:id]` after a statement, and a reply renders each
 * marker as a numbered link to its source (numbered by first appearance of
 * each URL). Markers with an id none of the reply's tool calls produced are
 * dropped; fenced code is left alone. Stored replies keep the raw markers.
 */

export interface CitationSource {
  id: string
  title: string
  url: string
}

export interface CitationToolCall {
  tool_name: string
  tool_output?: string | null
}

const FETCH_CITATION_LABEL = '**Citation id:** '
const MARKER = /\[cite:([A-Za-z0-9_-]{1,32})\]/g

function searchSources(output: string): CitationSource[] {
  let value: unknown
  try {
    value = JSON.parse(output)
  } catch {
    return []
  }
  const results = (value as { results?: unknown } | null)?.results
  if (!Array.isArray(results)) return []
  return results.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return []
    const { id, title, url } = item as Record<string, unknown>
    if (typeof id !== 'string' || !id || typeof url !== 'string' || !url) return []
    return [{ id, title: typeof title === 'string' ? title : '', url }]
  })
}

function fetchSource(output: string): CitationSource[] {
  let id = ''
  let title = ''
  let url = ''
  for (const line of output.split('\n')) {
    if (line === '---') break
    if (line.startsWith('# ')) title = line.slice(2).trim()
    else if (line.startsWith('**URL:** ')) url = line.slice('**URL:** '.length).trim()
    else if (line.startsWith(FETCH_CITATION_LABEL))
      id = line.slice(FETCH_CITATION_LABEL.length).trim()
  }
  return id && url ? [{ id, title, url }] : []
}

/** The sources a reply's tool calls offer. */
export function citationSources(calls: CitationToolCall[]): CitationSource[] {
  return calls.flatMap((call) => {
    if (!call.tool_output) return []
    if (call.tool_name === 'web_search') return searchSources(call.tool_output)
    if (call.tool_name === 'web_fetch') return fetchSource(call.tool_output)
    return []
  })
}

/** A URL that cannot end a markdown link destination early. */
function linkDestination(url: string): string {
  return url
    .replaceAll(' ', '%20')
    .replaceAll('(', '%28')
    .replaceAll(')', '%29')
    .replaceAll('<', '%3C')
    .replaceAll('>', '%3E')
}

/** `content` with each `[cite:id]` marker turned into `[[n]](url)`. */
export function linkCitations(content: string, sources: CitationSource[]): string {
  if (!content.includes('[cite:')) return content
  const byId = new Map(sources.map((source) => [source.id, source]))
  const numbers = new Map<string, number>()
  let inFence = false
  return content
    .split(/(?<=\n)/)
    .map((line) => {
      if (line.trimStart().startsWith('```')) inFence = !inFence
      if (inFence || !line.includes('[cite:')) return line
      return line.replace(MARKER, (_marker, id: string) => {
        const source = byId.get(id)
        if (!source) return ''
        let number = numbers.get(source.url)
        if (number === undefined) {
          number = numbers.size + 1
          numbers.set(source.url, number)
        }
        return `[[${number}]](${linkDestination(source.url)})`
      })
    })
    .join('')
}
