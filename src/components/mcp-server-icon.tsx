import { useMemo } from 'react'
import { Plug } from 'lucide-react'
import { getToolIconByName } from '@/components/builtin-tool-icon'
import { IconImage, type ToolIconComponent } from '@/components/icon-image'
import { siteIconComponent } from '@/components/site-icon'
import { buildServerIconLookup, mcpToolTarget, type ServerIconLookup } from '@/lib/mcp-server-icon'
import { webToolSiteUrl } from '@/lib/site-icon'
import { parseToolName } from '@/lib/tool-name'
import { cn } from '@/lib/utils'
import { useMcpStore, type McpConnectionStatus } from '@/stores/mcpStore'

export type { ToolIconComponent } from '@/components/icon-image'

/** A server's icon image; falls back to the plug if it fails to decode. */
function ServerIconImage({ url, className }: { url: string; className?: string }) {
  return <IconImage url={url} fallback={Plug} className={className} />
}

// One component per icon URL, so a re-render keeps the same element type
// (no remount, no image flicker).
const serverIconComponents = new Map<string, ToolIconComponent>()

function serverIconComponent(url: string): ToolIconComponent {
  let component = serverIconComponents.get(url)
  if (!component) {
    const ServerIcon: ToolIconComponent = ({ className }) => (
      <ServerIconImage url={url} className={className} />
    )
    ServerIcon.displayName = 'McpServerIcon'
    component = ServerIcon
    serverIconComponents.set(url, component)
  }
  return component
}

/**
 * The glyph for a tool call. Calls on an MCP server (its tools, and the
 * schema, tool-use and resource-read meta-tools naming it) show the
 * server's own icon once it has loaded and the plug until then. Web
 * fetches show the fetched site's icon and searches the engine's, with
 * the globe or magnifier until then. Other tools keep their built-in icon.
 */
export function resolveToolIcon(
  toolName: string,
  toolInput: string | undefined,
  lookup: ServerIconLookup,
  toolOutput?: string
): ToolIconComponent {
  const target = mcpToolTarget(toolName, toolInput)
  if (!target.isMcp) {
    const builtinName = parseToolName(toolName).toolName
    const BuiltinIcon = getToolIconByName(builtinName)
    const siteUrl = webToolSiteUrl(builtinName, toolInput, toolOutput)
    return siteUrl ? siteIconComponent(siteUrl, BuiltinIcon) : BuiltinIcon
  }
  const url = target.serverName ? lookup(target.serverName) : undefined
  return url ? serverIconComponent(url) : Plug
}

/** Server-icon lookup that follows the store (servers and resolved icons). */
export function useServerIconLookup(): ServerIconLookup {
  const servers = useMcpStore((s) => s.servers)
  const icons = useMcpStore((s) => s.serverIcons)
  return useMemo(() => buildServerIconLookup(servers, icons), [servers, icons])
}

/** The glyph for one tool call, kept current as server icons load. */
export function useToolIcon(
  toolName: string,
  toolInput?: string,
  toolOutput?: string
): ToolIconComponent {
  const lookup = useServerIconLookup()
  return useMemo(
    () => resolveToolIcon(toolName, toolInput, lookup, toolOutput),
    [toolName, toolInput, lookup, toolOutput]
  )
}

const STATUS_DOT_CLASS: Record<McpConnectionStatus, string> = {
  idle: 'bg-muted-foreground/40',
  connecting: 'bg-warning animate-pulse',
  connected: 'bg-success',
  needs_auth: 'bg-warning',
  error: 'bg-destructive',
}

interface McpServerAvatarProps {
  serverId: string
  status: McpConnectionStatus
  /** Spoken and hover text for the status dot. */
  statusLabel: string
  className?: string
}

/**
 * A server's icon (the plug until it has loaded) in a tile, with its
 * connection status as a dot on the upper-right corner.
 */
export function McpServerAvatar({
  serverId,
  status,
  statusLabel,
  className,
}: McpServerAvatarProps) {
  const url = useMcpStore((s) => s.serverIcons[serverId])
  const iconClass = 'h-5 w-5 text-muted-foreground'
  return (
    <div
      className={cn(
        'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-md border bg-muted/40',
        className
      )}
      data-testid="mcp-server-avatar"
    >
      {url ? (
        // Keyed by URL so a new icon gets a fresh decode-failure state.
        <ServerIconImage key={url} url={url} className={iconClass} />
      ) : (
        <Plug className={iconClass} aria-hidden="true" />
      )}
      <span
        role="img"
        aria-label={statusLabel}
        title={statusLabel}
        data-status={status}
        className={cn(
          'absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full ring-2 ring-background',
          STATUS_DOT_CLASS[status]
        )}
      />
    </div>
  )
}
