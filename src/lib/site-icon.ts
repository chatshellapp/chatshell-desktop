/**
 * Which site a web tool call shows the icon of, and the page title a fetch
 * shows. Mirrors `web_tool_site_url` and `fetch_output_title` in
 * chatshell-agent-core (`web_fetch::site_icon`); the icon itself is
 * resolved and cached by core (`resolve_site_icon`).
 */

/** Home pages of the search engines, by the name `web_search` records. */
const SEARCH_ENGINE_HOMES: Record<string, string> = {
  duckduckgo: 'https://duckduckgo.com/',
  yahoo: 'https://search.yahoo.com/',
  bing: 'https://www.bing.com/',
}

/** An engine's home page, by its name or settings id (any case). */
export function searchEngineHome(engine: string | null | undefined): string | null {
  return engine ? (SEARCH_ENGINE_HOMES[engine.trim().toLowerCase()] ?? null) : null
}

/** The origin icons are keyed by, for `http(s)` URLs only. */
export function siteOrigin(url: string): string | null {
  try {
    const parsed = new URL(url.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.hostname ? parsed.origin : null
  } catch {
    return null
  }
}

/** Tool outputs may be stored JSON-encoded (a quoted string); unwrap that. */
function unwrapOutput(output: string): string {
  try {
    const parsed: unknown = JSON.parse(output)
    return typeof parsed === 'string' ? parsed : output
  } catch {
    return output
  }
}

function parseObject(json: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(json)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * The site a web tool call shows the icon of: the fetched page for
 * `web_fetch`, the engine that served the results for `web_search` (the
 * preferred engine while the search runs). `null` for other tools, and
 * while it is not known yet.
 */
export function webToolSiteUrl(
  toolName: string,
  toolInput?: string,
  toolOutput?: string,
  preferredEngine?: string | null
): string | null {
  if (toolName === 'web_fetch') {
    const url = toolInput ? parseObject(toolInput)?.url : undefined
    return typeof url === 'string' && siteOrigin(url) ? url.trim() : null
  }
  if (toolName === 'web_search') {
    // Still searching: the engine set in Settings, which answers unless
    // it fails and a fallback engine takes over (then the output says so).
    if (!toolOutput) return searchEngineHome(preferredEngine)
    const engine = parseObject(unwrapOutput(toolOutput))?.engine
    return typeof engine === 'string' ? searchEngineHome(engine) : null
  }
  return null
}

/** The page title a `web_fetch` output starts with (`# <title>`), if any. */
export function fetchOutputTitle(toolOutput?: string): string | null {
  if (!toolOutput) return null
  const first = unwrapOutput(toolOutput)
    .split('\n')
    .find((line) => line.trim() !== '')
  if (!first?.startsWith('# ')) return null
  const title = first.slice(2).trim()
  return title || null
}
