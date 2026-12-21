import { describe, it, expect, beforeEach } from 'vitest'
import { act, render } from '@testing-library/react'
import { ToolCallPreview } from '@/components/attachment-preview/tool-call-preview'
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

  it('shows the wrench until the server icon loads, then the icon', () => {
    const { container } = render(
      <ToolCallPreview toolCall={makeToolCall('mcp__Docs-Server__search')} />
    )
    expect(headerIcon(container)?.tagName.toLowerCase()).toBe('svg')
    expect(headerIcon(container)?.getAttribute('class')).toContain('lucide-wrench')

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
