import { describe, it, expect } from 'vitest'
import {
  defaultProcessExpanded,
  formatProcessDuration,
  flattenThought,
  savedWallMs,
  splitDuration,
  summarizeProcessGroup,
  toolLabelKind,
  toolStepStatus,
  type ProcessToolInput,
} from '../process-group'

const tool = (id: string, status: ProcessToolInput['status']): ProcessToolInput => ({
  id,
  labelKind: 'bash',
  status,
})

const base = { live: false, thinkingBlocks: 0, thinkingActive: false, tools: [] }

describe('toolStepStatus', () => {
  it('maps stored statuses to the shared vocabulary', () => {
    expect(toolStepStatus('success')).toBe('completed')
    expect(toolStepStatus('error')).toBe('failed')
    expect(toolStepStatus('cancelled')).toBe('canceled')
    expect(toolStepStatus('running')).toBe('running')
    expect(toolStepStatus('pending')).toBe('pending')
  })

  it('marks an auto-review block as blocked unless it was overridden', () => {
    expect(toolStepStatus('error', { kind: 'denied', overridden: false })).toBe('blocked')
    expect(toolStepStatus('error', { kind: 'failed', overridden: false })).toBe('blocked')
    expect(toolStepStatus('error', { kind: 'jail_denied', overridden: false })).toBe('blocked')
    expect(toolStepStatus('success', { kind: 'denied', overridden: true })).toBe('completed')
    expect(toolStepStatus('success', { kind: 'allowed', overridden: false })).toBe('completed')
  })
})

describe('toolLabelKind', () => {
  // Every tool the agent core registers (crates' `const NAME`) plus
  // ask_user: each must have a friendly label, never the generic one.
  it.each([
    ['web_search', 'webSearch'],
    ['web_fetch', 'webFetch'],
    ['bash', 'bash'],
    ['kill_shell', 'killShell'],
    ['read', 'read'],
    ['write', 'write'],
    ['edit', 'edit'],
    ['glob', 'glob'],
    ['grep', 'grep'],
    ['skill', 'skill'],
    ['ask_user', 'askUser'],
    ['mcp_tool_use', 'mcp'],
    ['mcp_schema', 'mcpSchema'],
    ['mcp_resource_read', 'mcpResource'],
  ])('labels %s', (name, kind) => {
    expect(toolLabelKind(name, false)).toBe(kind)
  })

  it('maps built-in tools, MCP tools, and unknown tools', () => {
    expect(toolLabelKind('web_search', false)).toBe('webSearch')
    expect(toolLabelKind('kill_shell', false)).toBe('killShell')
    expect(toolLabelKind('anything', true)).toBe('mcp')
    expect(toolLabelKind('mystery', false)).toBe('generic')
  })
})

describe('summarizeProcessGroup', () => {
  it('names the first unfinished tool while live (tools run in order)', () => {
    const summary = summarizeProcessGroup({
      ...base,
      live: true,
      tools: [
        { id: 'a', labelKind: 'read', status: 'running' },
        { id: 'b', labelKind: 'webSearch', status: 'running' },
      ],
    })
    expect(summary.status).toBe('running')
    expect(summary.active).toEqual({ kind: 'tool', labelKind: 'read' })
  })

  it('names thinking when no tool runs', () => {
    const summary = summarizeProcessGroup({
      ...base,
      live: true,
      thinkingBlocks: 1,
      thinkingActive: true,
    })
    expect(summary.active).toEqual({ kind: 'thinking' })
  })

  it('counts every requested tool, including blocked and failed ones', () => {
    const summary = summarizeProcessGroup({
      ...base,
      thinkingBlocks: 2,
      tools: [tool('a', 'completed'), tool('b', 'blocked'), tool('c', 'failed')],
    })
    expect(summary.toolCount).toBe(3)
    expect(summary.status).toBe('partially_failed')
  })

  it('reports blocked when every tool was blocked', () => {
    const summary = summarizeProcessGroup({ ...base, tools: [tool('a', 'blocked')] })
    expect(summary.status).toBe('blocked')
  })

  it('reports failed when no tool completed', () => {
    const summary = summarizeProcessGroup({
      ...base,
      tools: [tool('a', 'failed'), tool('b', 'blocked')],
    })
    expect(summary.status).toBe('failed')
  })

  it('prefers the session outcome', () => {
    expect(
      summarizeProcessGroup({ ...base, outcome: 'failed', tools: [tool('a', 'completed')] }).status
    ).toBe('failed')
    expect(
      summarizeProcessGroup({ ...base, outcome: 'stopped', tools: [tool('a', 'completed')] }).status
    ).toBe('canceled')
    expect(summarizeProcessGroup({ ...base, tools: [tool('a', 'canceled')] }).status).toBe(
      'canceled'
    )
  })
})

describe('defaultProcessExpanded', () => {
  const completed = summarizeProcessGroup({ ...base, tools: [tool('a', 'completed')] })

  it('stays open while running so text between tool calls stays in place', () => {
    const running = summarizeProcessGroup({ ...base, live: true, tools: [tool('a', 'running')] })
    expect(defaultProcessExpanded(running, false)).toBe(true)
    expect(defaultProcessExpanded(running, true)).toBe(true)
  })

  it('collapses behind an answer and expands without one', () => {
    expect(defaultProcessExpanded(completed, true)).toBe(false)
    expect(defaultProcessExpanded(completed, false)).toBe(true)
  })

  it('collapses behind an answer even when calls failed or were blocked', () => {
    // The agent works around failures and reports what it could not do
    const troubled = summarizeProcessGroup({
      ...base,
      tools: [tool('a', 'completed'), tool('b', 'blocked'), tool('c', 'failed')],
    })
    expect(defaultProcessExpanded(troubled, true)).toBe(false)
    expect(defaultProcessExpanded(troubled, false)).toBe(true)
  })
})

describe('formatProcessDuration', () => {
  it('formats seconds, minutes, and hours', () => {
    expect(formatProcessDuration(400)).toBe('0s')
    expect(formatProcessDuration(12_400)).toBe('12s')
    expect(formatProcessDuration(65_000)).toBe('1m 5s')
    expect(formatProcessDuration(120_000)).toBe('2m')
    expect(formatProcessDuration(3_720_000)).toBe('1h 2m')
  })
})

describe('savedWallMs', () => {
  it('uses the gap between the user message and the first reply', () => {
    expect(savedWallMs('2026-12-11T16:17:33.791Z', '2026-12-11T16:18:23.203Z', true)).toBe(49_412)
  })

  it('is unknown for a regenerated reply or a missing user message', () => {
    expect(savedWallMs('2026-12-11T16:17:33Z', '2026-12-11T16:18:23Z', false)).toBeUndefined()
    expect(savedWallMs(undefined, '2026-12-11T16:18:23Z', true)).toBeUndefined()
  })
})

describe('splitDuration', () => {
  it('splits whole minutes and seconds', () => {
    expect(splitDuration(49_412)).toEqual({ minutes: 0, seconds: 49 })
    expect(splitDuration(65_000)).toEqual({ minutes: 1, seconds: 5 })
  })
})

describe('flattenThought', () => {
  it('drops Markdown marks and collapses whitespace', () => {
    expect(flattenThought('## Plan\n\n- **Read** the `config`  file')).toBe(
      'Plan - Read the config file'
    )
  })

  it('only grows at its end while the text streams', () => {
    const full = 'First idea.\n\nSecond **point** here'
    const flat = flattenThought(full) as string
    for (let n = 1; n < full.length; n++) {
      const partial = flattenThought(full.slice(0, n))
      if (partial !== null) expect(flat.startsWith(partial.trimEnd())).toBe(true)
    }
  })

  it('has nothing to show for empty reasoning', () => {
    expect(flattenThought('')).toBeNull()
    expect(flattenThought('  \n ')).toBeNull()
  })
})
