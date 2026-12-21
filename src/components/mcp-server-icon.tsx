import { useMemo, useState, type ComponentType } from 'react'
import { Plug } from 'lucide-react'
import { getToolIconByName } from '@/components/builtin-tool-icon'
import { buildServerIconLookup, mcpToolTarget, type ServerIconLookup } from '@/lib/mcp-server-icon'
import { parseToolName } from '@/lib/tool-name'
import { cn } from '@/lib/utils'
import { useMcpStore, type McpConnectionStatus } from '@/stores/mcpStore'

/** Anything rendered as a tool's glyph: a Lucide icon or a server's image. */
export type ToolIconComponent = ComponentType<{
  className?: string
  'aria-hidden'?: boolean | 'true' | 'false'
}>

/** A server's icon image; falls back to the plug if it fails to decode. */
function ServerIconImage({ url, className }: { url: string; className?: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <Plug className={className} aria-hidden="true" />
  return (
    <img
      src={url}
      alt=""
      aria-hidden="true"
      draggable={false}
      onError={() => setFailed(true)}
      className={cn(className, 'object-contain rounded-[2px]')}
    />
  )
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
 * server's own icon once it has loaded and the plug until then; other
 * tools keep their built-in icon.
 */
export function resolveToolIcon(
  toolName: string,
  toolInput: string | undefined,
  lookup: ServerIconLookup
): ToolIconComponent {
  const target = mcpToolTarget(toolName, toolInput)
  if (!target.isMcp) return getToolIconByName(parseToolName(toolName).toolName)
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
export function useToolIcon(toolName: string, toolInput?: string): ToolIconComponent {
  const lookup = useServerIconLookup()
  return useMemo(() => resolveToolIcon(toolName, toolInput, lookup), [toolName, toolInput, lookup])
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
