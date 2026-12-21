import { useMemo, useState, type ComponentType } from 'react'
import { Wrench } from 'lucide-react'
import { getToolIconByName } from '@/components/builtin-tool-icon'
import { buildServerIconLookup, mcpToolTarget, type ServerIconLookup } from '@/lib/mcp-server-icon'
import { parseToolName } from '@/lib/tool-name'
import { cn } from '@/lib/utils'
import { useMcpStore } from '@/stores/mcpStore'

/** Anything rendered as a tool's glyph: a Lucide icon or a server's image. */
export type ToolIconComponent = ComponentType<{
  className?: string
  'aria-hidden'?: boolean | 'true' | 'false'
}>

/** A server's icon image; falls back to the wrench if it fails to decode. */
function ServerIconImage({ url, className }: { url: string; className?: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <Wrench className={className} aria-hidden="true" />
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
 * server's own icon once it has loaded and the wrench until then; other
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
  return url ? serverIconComponent(url) : Wrench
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
