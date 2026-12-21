import { parseToolName } from '@/lib/tool-name'

/** Built-in tools that act on one MCP server named by their `server` argument. */
const MCP_META_TOOLS = new Set(['mcp_schema', 'mcp_tool_use', 'mcp_resource_read'])

/**
 * A server name as it appears in `mcp__<server>__<tool>`: ASCII letters,
 * digits and hyphens, everything else turned into a hyphen, edges trimmed.
 * Mirrors `sanitize_server_name` in chatshell-agent-core.
 */
export function sanitizeServerName(name: string): string {
  return name.replace(/[^A-Za-z0-9-]/g, '-').replace(/^-+|-+$/g, '')
}

export interface McpToolTarget {
  /** The call talks to an MCP server (a server tool or an MCP meta-tool). */
  isMcp: boolean
  /** The server it talks to, when known (meta-tool input may still stream). */
  serverName?: string
}

/** Which MCP server, if any, a tool call reads from or invokes. */
export function mcpToolTarget(toolName: string, toolInput?: string): McpToolTarget {
  const parsed = parseToolName(toolName)
  if (parsed.type === 'mcp') return { isMcp: true, serverName: parsed.serverName }
  if (!MCP_META_TOOLS.has(parsed.toolName)) return { isMcp: false }
  try {
    const server: unknown = toolInput ? JSON.parse(toolInput)?.server : undefined
    if (typeof server === 'string' && server.trim()) return { isMcp: true, serverName: server }
  } catch {
    // Input still streaming or malformed: the server is not known yet.
  }
  return { isMcp: true }
}

/** Looks up a server's icon `data:` URL by the name a tool call uses. */
export type ServerIconLookup = (serverName: string) => string | undefined

/**
 * Builds the lookup from the configured servers and their resolved icons
 * (keyed by server id). Names are compared in sanitized form, the form
 * desktop tool names carry.
 */
export function buildServerIconLookup(
  servers: ReadonlyArray<{ id: string; name: string; type: string }>,
  icons: Readonly<Record<string, string>>
): ServerIconLookup {
  const byName = new Map<string, string>()
  for (const server of servers) {
    if (server.type !== 'mcp') continue
    const url = icons[server.id]
    const key = sanitizeServerName(server.name)
    if (url && key && !byName.has(key)) byName.set(key, url)
  }
  return (serverName) => byName.get(sanitizeServerName(serverName))
}
