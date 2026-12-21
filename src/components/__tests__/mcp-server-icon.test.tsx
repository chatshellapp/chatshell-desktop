import { describe, it, expect, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { ToolCallPreview } from '@/components/attachment-preview/tool-call-preview'
import { McpServerAvatar } from '@/components/mcp-server-icon'
import { useMcpStore } from '@/stores/mcpStore'
import type { Tool, ToolCall } from '@/types'

const ICON = 'data:image/png;base64,iVBORw0KGgo='

function makeToolCall(tool_name: string, tool_input = '{}'): ToolCall {
  return {
    id: 'tc-1',
    message_id: 'm-1',
    call_id: null,
    tool_name,
    tool_input,
    status: 'success',
    display_order: 0,
    created_at: '2026-01-01T00:00:00Z',
  }
}

function setServer(icons: Record<string, string>) {
  useMcpStore.setState({
    servers: [{ id: 'srv-1', name: 'Docs Server', type: 'mcp' } as Tool],
    serverIcons: icons,
  })
}

function headerIcon(container: HTMLElement) {
  return container.querySelector('button > :first-child')
}

describe('MCP server icons on tool calls', () => {
  beforeEach(() => setServer({}))

  it('shows the plug until the server icon loads, then the icon', () => {
    const { container } = render(
      <ToolCallPreview toolCall={makeToolCall('mcp__Docs-Server__search')} />
    )
    expect(headerIcon(container)?.tagName.toLowerCase()).toBe('svg')
    expect(headerIcon(container)?.getAttribute('class')).toContain('lucide-plug')

    act(() => setServer({ 'srv-1': ICON }))
    expect(headerIcon(container)?.tagName.toLowerCase()).toBe('img')
    expect(headerIcon(container)?.getAttribute('src')).toBe(ICON)
  })

  it.each(['mcp_schema', 'mcp_tool_use', 'mcp_resource_read'])(
    'uses the icon of the server named by %s',
    (tool) => {
      setServer({ 'srv-1': ICON })
      const { container } = render(
        <ToolCallPreview
          toolCall={makeToolCall(tool, JSON.stringify({ server: 'Docs Server', tool: 'x' }))}
        />
      )
      expect(headerIcon(container)?.getAttribute('src')).toBe(ICON)
    }
  )

  it('keeps built-in tool icons', () => {
    setServer({ 'srv-1': ICON })
    const { container } = render(<ToolCallPreview toolCall={makeToolCall('bash')} />)
    expect(headerIcon(container)?.getAttribute('class')).toContain('lucide-terminal')
  })
})

describe('McpServerAvatar', () => {
  beforeEach(() => setServer({}))

  it('shows the plug with the status dot until the icon loads', () => {
    render(<McpServerAvatar serverId="srv-1" status="connecting" statusLabel="Connecting" />)
    const avatar = screen.getByTestId('mcp-server-avatar')
    expect(avatar.querySelector('svg')?.getAttribute('class')).toContain('lucide-plug')
    const dot = screen.getByRole('img', { name: 'Connecting' })
    expect(dot).toHaveAttribute('data-status', 'connecting')
    expect(dot.className).toContain('-top-1')
    expect(dot.className).toContain('-right-1')
  })

  it('shows the loaded server icon and follows the status', () => {
    setServer({ 'srv-1': ICON })
    const { rerender } = render(
      <McpServerAvatar serverId="srv-1" status="connected" statusLabel="Connected" />
    )
    expect(screen.getByTestId('mcp-server-avatar').querySelector('img')).toHaveAttribute(
      'src',
      ICON
    )
    expect(screen.getByRole('img', { name: 'Connected' }).className).toContain('bg-success')

    rerender(<McpServerAvatar serverId="srv-1" status="error" statusLabel="Connection failed" />)
    expect(screen.getByRole('img', { name: 'Connection failed' }).className).toContain(
      'bg-destructive'
    )
  })
})
