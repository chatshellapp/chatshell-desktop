import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import i18n from '@/lib/i18n'
import { useMcpStore } from '@/stores/mcpStore'
import type { Tool } from '@/types'
import { TOOL_TYPE_MCP } from '@/types/tool'
import { McpServersSettings } from '../mcp-servers-settings'

void i18n

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const deleteServer = vi.fn(() => Promise.resolve())

const server = {
  id: 'srv-1',
  name: 'Everything',
  type: TOOL_TYPE_MCP,
  endpoint: 'http://localhost:3001/mcp',
  config: JSON.stringify({ transport: 'http' }),
  description: null,
  is_enabled: true,
} as unknown as Tool

function setServers(servers: Tool[]) {
  useMcpStore.setState({
    servers,
    isLoading: false,
    ensureLoaded: () => Promise.resolve(),
    deleteServer,
    connectionStatus: { 'srv-1': 'idle' },
  })
}

// Radix menus open on pointerdown, not click.
function openMenu(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
}

describe('Settings > MCP Servers', () => {
  beforeEach(() => {
    deleteServer.mockClear()
  })

  it('shows an empty state with an add button when no server exists', () => {
    setServers([])
    render(<McpServersSettings />)
    expect(screen.getByText('No MCP servers yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /add server/i })).toBeInTheDocument()
  })

  it('asks for confirmation before deleting a server', async () => {
    setServers([server])
    render(<McpServersSettings />)

    const row = screen.getByTestId('mcp-server-srv-1')
    openMenu(row.querySelector('[aria-label="More actions"]') as HTMLElement)
    fireEvent.click(await screen.findByRole('menuitem', { name: /delete/i }))

    expect(deleteServer).not.toHaveBeenCalled()
    expect(await screen.findByText('Delete Everything?')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(deleteServer).toHaveBeenCalledWith('srv-1')
  })
})
