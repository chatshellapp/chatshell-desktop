import { describe, it, expect } from 'vitest'
import { buildServerIconLookup, mcpToolTarget, sanitizeServerName } from '../mcp-server-icon'

describe('sanitizeServerName', () => {
  it('matches the backend form used in mcp__<server>__<tool>', () => {
    expect(sanitizeServerName('My Server')).toBe('My-Server')
    expect(sanitizeServerName('a b_c!d')).toBe('a-b-c-d')
    expect(sanitizeServerName('-edges-')).toBe('edges')
    expect(sanitizeServerName('  spaced  ')).toBe('spaced')
  })
})

describe('mcpToolTarget', () => {
  it('reads the server from a server tool name', () => {
    expect(mcpToolTarget('mcp__My-Server__search')).toEqual({
      isMcp: true,
      serverName: 'My-Server',
    })
  })

  it.each(['mcp_schema', 'mcp_tool_use', 'mcp_resource_read'])(
    'reads the server argument of %s',
    (tool) => {
      expect(mcpToolTarget(tool, JSON.stringify({ server: 'My Server', tool: 'x' }))).toEqual({
        isMcp: true,
        serverName: 'My Server',
      })
    }
  )

  it('knows a meta-tool is MCP while its input is still streaming', () => {
    expect(mcpToolTarget('mcp_tool_use', '{"server": "My')).toEqual({ isMcp: true })
  })

  it('leaves built-in tools alone', () => {
    expect(mcpToolTarget('bash', JSON.stringify({ server: 'x' }))).toEqual({ isMcp: false })
  })
})

describe('buildServerIconLookup', () => {
  const servers = [
    { id: 's1', name: 'My Server', type: 'mcp' },
    { id: 's2', name: 'No Icon', type: 'mcp' },
    { id: 'b1', name: 'bash', type: 'builtin' },
  ]
  const icons = { s1: 'data:image/png;base64,AA==', b1: 'data:image/png;base64,BB==' }

  it('finds an icon by raw or sanitized server name', () => {
    const lookup = buildServerIconLookup(servers, icons)
    expect(lookup('My Server')).toBe(icons.s1)
    expect(lookup('My-Server')).toBe(icons.s1)
  })

  it('returns nothing for servers without a loaded icon or non-MCP tools', () => {
    const lookup = buildServerIconLookup(servers, icons)
    expect(lookup('No Icon')).toBeUndefined()
    expect(lookup('bash')).toBeUndefined()
    expect(lookup('Unknown')).toBeUndefined()
  })
})
