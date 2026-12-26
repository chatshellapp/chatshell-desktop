import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within, waitFor } from '@testing-library/react'
import i18n from '@/lib/i18n'
import { ProcessGroup, segmentSteps, type ProcessStepItem } from '../ProcessGroup'
import { liveRunFoldKey, useRunFoldStore } from '@/stores/runFoldStore'
import { useAutoReviewStore } from '@/stores/autoReviewStore'
import { useProcessMarkStore } from '@/stores/processMarkStore'
import type { ToolCall } from '@/types'

void i18n

function savedTool(id: string, toolName: string, status = 'success', input = '{}'): ToolCall {
  return {
    id,
    call_id: null,
    message_id: 'm1',
    tool_name: toolName,
    tool_input: input,
    tool_output: '"ok"',
    status,
    display_order: 0,
    created_at: '2026-12-11T00:00:00Z',
  }
}

const toolStep = (toolCall: ToolCall, streaming = false): ProcessStepItem => ({
  kind: 'tool',
  id: toolCall.id,
  toolCall,
  streaming,
})

// The shape of the "call 9 tools in 3 groups" run: a sentence, three tools,
// thinking, a report, three more tools (the final report is the answer).
const runSteps: ProcessStepItem[] = [
  { kind: 'content', id: 'c0', content: "I'll call 3 tools per group." },
  toolStep(savedTool('t1', 'bash', 'success', '{"command":"uname -a"}')),
  toolStep(savedTool('t2', 'glob')),
  toolStep(savedTool('t3', 'web_search', 'success', '{"query":"MCP"}')),
  { kind: 'thinking', id: 'th1', content: 'Group 1 done.', active: false },
  { kind: 'content', id: 'c1', content: 'Group 1 results' },
  toolStep(savedTool('t4', 'web_fetch')),
]

describe('segmentSteps', () => {
  it('merges consecutive tool calls and thinking into one line between text', () => {
    const segments = segmentSteps(runSteps)
    expect(segments.map((s) => s.kind)).toEqual(['content', 'cluster', 'content', 'cluster'])
    const first = segments[1]
    expect(first.kind === 'cluster' && first.entries.map((e) => e.id)).toEqual([
      't1',
      't2',
      't3',
      'th1',
    ])
    expect(first.id).toBe('t1')
  })
})

describe('ProcessGroup', () => {
  beforeEach(() => {
    useRunFoldStore.setState({ overrides: {}, justSaved: {} })
    useAutoReviewStore.setState({ markers: {} })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('says how long the turn took once done and folds the process behind the answer', () => {
    render(<ProcessGroup foldKey="m1" live={false} hasAnswer steps={runSteps} wallMs={49_412} />)

    expect(screen.getByText('Worked for 49 seconds')).toBeInTheDocument()
    expect(screen.queryByText("I'll call 3 tools per group.")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { expanded: false }))
    // Text between tool calls reads as body text, not muted
    const sentence = screen.getByText("I'll call 3 tools per group.")
    expect(sentence.closest('.prose')).toHaveClass('text-base', 'text-foreground')
    // One line per run of consecutive steps, led by its first tool's icon
    const lines = document.querySelectorAll('[data-process-cluster]')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toHaveTextContent('Relevant tools have been used')
    expect(lines[0].querySelector('svg')).not.toBeNull()
  })

  it('names no tool objects on a done line', () => {
    render(<ProcessGroup foldKey="m1" live={false} hasAnswer steps={runSteps} wallMs={49_412} />)
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(document.querySelector('[data-process-cluster-object]')).toBeNull()
  })

  it('names the running step, and nothing once the line is done', () => {
    const fetching = savedTool('f1', 'web_fetch', 'running', '{"url":"https://docs.rs/serde"}')
    const steps = (fetch: ToolCall): ProcessStepItem[] => [
      toolStep(savedTool('s1', 'web_search', 'success', '{"query":"serde docs"}')),
      toolStep(fetch, true),
    ]
    const { rerender } = render(
      <ProcessGroup foldKey={liveRunFoldKey('c1')} live hasAnswer={false} steps={steps(fetching)} />
    )
    const object = () => document.querySelector('[data-process-cluster-object]')
    expect(object()).toHaveTextContent('docs.rs')

    rerender(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live={false}
        hasAnswer={false}
        steps={steps({ ...fetching, status: 'success', tool_output: '"# Serde"' })}
      />
    )
    expect(object()).toBeNull()
  })

  it('keeps a just-loaded page on the live line, by its title, until the next step', () => {
    const fetched = {
      ...savedTool('f1', 'web_fetch', 'success', '{"url":"https://docs.rs/serde"}'),
      tool_output: JSON.stringify('# Serde - Rust\n\n**URL:** https://docs.rs/serde'),
    }
    const line = () => document.querySelector('[data-process-cluster]') as HTMLElement
    const object = () => document.querySelector('[data-process-cluster-object]')
    const { rerender } = render(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        hasAnswer={false}
        steps={[toolStep(fetched)]}
      />
    )
    expect(line()).toHaveTextContent('Read page')
    expect(object()).toHaveTextContent('Serde - Rust')
    // Not shimmering: it is done
    expect(line().querySelector('.process-shimmer')).toBeNull()

    // The next call starts: the line follows it
    rerender(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        hasAnswer={false}
        steps={[
          toolStep(fetched),
          toolStep(savedTool('s1', 'web_search', 'running', '{"query":"serde derive"}'), true),
        ]}
      />
    )
    expect(object()).toHaveTextContent('serde derive')

    // Text after it: the fetch is no longer at the live end
    rerender(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        hasAnswer={false}
        steps={[toolStep(fetched), { kind: 'content', id: 'c', content: 'Reading done.' }]}
      />
    )
    expect(object()).toBeNull()
  })

  it('names the server and tool of MCP calls on the line', () => {
    render(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        hasAnswer={false}
        steps={[
          toolStep(savedTool('m1', 'mcp__Docs__search', 'running', '{"query":"hooks"}'), true),
        ]}
      />
    )
    expect(document.querySelector('[data-process-cluster-object]')).toHaveTextContent(
      'Docs/search hooks'
    )
  })

  it('says Completed without a time for a turn under a second', () => {
    render(<ProcessGroup foldKey="m1" live={false} hasAnswer steps={runSteps} wallMs={400} />)
    expect(screen.getByText('Completed')).toBeInTheDocument()
    expect(screen.queryByText(/0 seconds/)).toBeNull()
  })

  it('says Thought for a thinking-only turn and Completed when not timed', () => {
    const thinkingOnly: ProcessStepItem[] = [
      { kind: 'thinking', id: 'th', content: 'plan', active: false },
    ]
    const { unmount } = render(
      <ProcessGroup foldKey="m1" live={false} hasAnswer steps={thinkingOnly} wallMs={12_000} />
    )
    expect(screen.getByText('Thought for 12 seconds')).toBeInTheDocument()
    unmount()

    // An earlier session's regenerated reply has no duration
    render(<ProcessGroup foldKey="m2" live={false} hasAnswer steps={runSteps} />)
    expect(screen.getByText('Completed')).toBeInTheDocument()
  })

  it('counts the run time live from submit and keeps the text in place', () => {
    vi.useFakeTimers()
    const startedAt = Date.now()
    vi.advanceTimersByTime(12_000)
    render(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        startedAt={startedAt}
        hasAnswer={false}
        steps={[
          { kind: 'content', id: 'content-0', content: "I'll call 3 tools per group." },
          toolStep(savedTool('t1', 'bash', 'running'), true),
          toolStep(savedTool('t2', 'web_search', 'running'), true),
          toolStep(savedTool('t3', 'mcp_schema', 'running'), true),
        ]}
      />
    )

    expect(screen.getByText('Working for 12 seconds')).toBeInTheDocument()
    expect(screen.getByText("I'll call 3 tools per group.")).toBeInTheDocument()
    // Calls issued together run in order: the line names the first one,
    // as visible text with the shimmer, no spinner and no tool count
    const label = screen.getByText('Running command')
    expect(label).toHaveClass('process-shimmer')
    const line = label.closest('[data-process-cluster]') as HTMLElement
    expect(line).toHaveTextContent(/^Running command$/)
    // Led by the running tool's own icon
    expect(line.querySelector('svg')).toHaveClass('lucide-terminal')

    act(() => {
      vi.advanceTimersByTime(2_000)
    })
    expect(screen.getByText('Working for 14 seconds')).toBeInTheDocument()
  })

  it("switches the line to the running step's icon, then the first tool's once done", () => {
    const running = (statuses: [string, string, string]) => [
      toolStep(savedTool('t1', 'bash', statuses[0]), statuses[0] === 'running'),
      toolStep(savedTool('t2', 'web_search', statuses[1]), statuses[1] === 'running'),
      toolStep(savedTool('t3', 'read', statuses[2]), statuses[2] === 'running'),
    ]
    const icon = () =>
      (document.querySelector('[data-process-cluster]') as HTMLElement).querySelector('svg')
    const { rerender } = render(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        startedAt={Date.now()}
        hasAnswer={false}
        steps={running(['success', 'running', 'running'])}
      />
    )
    expect(screen.getByText('Searching the web')).toBeInTheDocument()
    expect(icon()).toHaveClass('lucide-search')

    rerender(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        startedAt={Date.now()}
        hasAnswer={false}
        steps={running(['success', 'success', 'success'])}
      />
    )
    expect(screen.getByText('Relevant tools have been used')).toBeInTheDocument()
    expect(icon()).toHaveClass('lucide-terminal')
  })

  it("leads running and queued entries with their tool's icon, shimmering the running one", () => {
    render(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        startedAt={Date.now()}
        hasAnswer={false}
        steps={[
          toolStep(savedTool('t1', 'bash', 'running'), true),
          toolStep(savedTool('t2', 'web_search', 'pending'), true),
        ]}
      />
    )
    fireEvent.click(document.querySelector('[data-process-cluster]') as HTMLElement)
    const row = (id: string) => document.querySelector(`[data-process-step="${id}"]`) as HTMLElement
    // No spinner: the tool's own glyph leads the row
    expect(row('t1').querySelector('svg')).toHaveClass('lucide-terminal')
    expect(row('t2').querySelector('svg')).toHaveClass('lucide-search')
    expect(document.querySelector('[data-process-step] .lucide-loader-circle')).toBeNull()
    // Only the call executing now shimmers
    expect(within(row('t1')).getByText('Running command')).toHaveClass('process-shimmer')
    expect(within(row('t2')).getByText('Searching the web')).not.toHaveClass('process-shimmer')
  })

  it('leads a done line with its first tool call, not the thinking before it', () => {
    render(
      <ProcessGroup
        foldKey="m1"
        live={false}
        hasAnswer={false}
        steps={[
          { kind: 'thinking', id: 'th', content: 'plan', active: false },
          toolStep(savedTool('t1', 'web_search')),
          toolStep(savedTool('t2', 'bash')),
        ]}
      />
    )
    const line = document.querySelector('[data-process-cluster]') as HTMLElement
    expect(line.querySelector('svg')).toHaveClass('lucide-search')
  })

  it('keeps the bulb for a thinking-only line', () => {
    render(
      <ProcessGroup
        foldKey="m1"
        live={false}
        hasAnswer={false}
        steps={[{ kind: 'thinking', id: 'th', content: 'plan', active: false }]}
      />
    )
    const line = document.querySelector('[data-process-cluster]') as HTMLElement
    expect(line.querySelector('svg')).toHaveClass('lucide-lightbulb')
  })

  it('shows the pre-token wait on the header line', () => {
    vi.useFakeTimers()
    const startedAt = Date.now()
    render(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        waiting
        startedAt={startedAt}
        hasAnswer={false}
        steps={[]}
      />
    )

    // Before the first event: the spinner alone, however long it takes
    expect(screen.getByRole('status', { name: 'Assistant is preparing' })).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(5_000)
    })
    expect(screen.queryByText(/for \d+ seconds?/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Still preparing/)).not.toBeInTheDocument()
  })

  it('names a slow preparation step after a second, then follows it', () => {
    vi.useFakeTimers()
    const props = {
      foldKey: liveRunFoldKey('c1'),
      live: true,
      waiting: true,
      startedAt: Date.now(),
      hasAnswer: false,
      steps: [],
    }
    const since = Date.now()
    const { rerender } = render(
      <ProcessGroup
        {...props}
        preparing={{ step: 'mcp', servers: ['Context7', 'Example', 'Local'], since }}
      />
    )
    // A fast step never shows text
    expect(document.querySelector('[data-preparing-step]')).toBeNull()

    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(screen.getByText('Connecting to Context7 and 2 more…')).toBeInTheDocument()

    rerender(<ProcessGroup {...props} preparing={{ step: 'mcp', servers: ['Example'], since }} />)
    expect(screen.getByText('Connecting to Example…')).toBeInTheDocument()

    rerender(
      <ProcessGroup
        {...props}
        preparing={{ step: 'attachments', count: 3, since: since - 2_000 }}
      />
    )
    expect(screen.getByText('Reading 3 attachments…')).toBeInTheDocument()

    // Done preparing: the spinner stands alone again
    rerender(<ProcessGroup {...props} preparing={null} />)
    expect(document.querySelector('[data-preparing-step]')).toBeNull()
  })

  it('names how a run ended on its own when there is no duration', () => {
    const { rerender } = render(
      <ProcessGroup
        foldKey="m1"
        live={false}
        outcome={{ kind: 'stopped' }}
        hasAnswer
        steps={runSteps}
      />
    )
    expect(screen.getByText('Stopped')).toBeInTheDocument()
    expect(screen.queryByText(/Completed/)).toBeNull()
    expect(screen.queryByText(/· Stopped/)).toBeNull()

    rerender(
      <ProcessGroup
        foldKey="m1"
        live={false}
        outcome={{ kind: 'failed', error: 'boom' }}
        hasAnswer
        steps={runSteps}
      />
    )
    expect(screen.getByText('Run failed')).toBeInTheDocument()
    expect(screen.queryByText(/Completed/)).toBeNull()

    // With a duration, the footer under the reply names how it ended
    rerender(
      <ProcessGroup
        foldKey="m1"
        live={false}
        outcome={{ kind: 'stopped' }}
        hasAnswer
        steps={runSteps}
        wallMs={12_000}
      />
    )
    expect(screen.getByText('Worked for 12 seconds')).toBeInTheDocument()
    expect(screen.queryByText(/· Stopped/)).toBeNull()
  })

  it('shows the running time from its first full second', () => {
    vi.useFakeTimers()
    const thinking: ProcessStepItem = { kind: 'thinking', id: 'k1', content: 'Hm', active: true }
    const props = {
      foldKey: liveRunFoldKey('c1'),
      live: true,
      startedAt: Date.now(),
      hasAnswer: false,
    }
    const { rerender } = render(<ProcessGroup {...props} steps={[thinking]} />)
    expect(screen.getByText('Thinking…')).toBeInTheDocument()
    expect(screen.queryByText(/0 seconds/)).toBeNull()

    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(screen.getByText('Thinking for 1 second')).toBeInTheDocument()

    // A tool call within the first second reads Working, still without time
    rerender(<ProcessGroup {...props} startedAt={Date.now()} steps={runSteps} />)
    expect(screen.getByText('Working…')).toBeInTheDocument()
  })

  it('reads Thinking while the turn has only thought, Working from its first tool call', () => {
    vi.useFakeTimers()
    const startedAt = Date.now() - 4_000
    const thinking: ProcessStepItem = {
      kind: 'thinking',
      id: 'k1',
      content: 'Let me think',
      active: true,
    }
    const props = {
      foldKey: liveRunFoldKey('c1'),
      live: true,
      startedAt,
      hasAnswer: false,
    }
    const { rerender } = render(<ProcessGroup {...props} steps={[thinking]} />)
    // Counted from startedAt, the first response event
    expect(screen.getByText('Thinking for 4 seconds')).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Generating response' })).toBeInTheDocument()

    rerender(<ProcessGroup {...props} steps={[thinking, ...runSteps]} />)
    expect(screen.getByText('Working for 4 seconds')).toBeInTheDocument()

    // Back to thinking after the tools: still Working
    rerender(<ProcessGroup {...props} steps={[...runSteps, { ...thinking, id: 'k2' }]} />)
    expect(screen.getByText('Working for 4 seconds')).toBeInTheDocument()

    // A reply that streams text without thinking or tools
    rerender(<ProcessGroup {...props} steps={[]} />)
    expect(screen.getByText('Working for 4 seconds')).toBeInTheDocument()
  })

  it('reports whether the running spinner is in view, until the run ends', () => {
    let report: ((entries: { isIntersecting: boolean }[]) => void) | undefined
    const disconnect = vi.fn()
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe() {}
        disconnect = disconnect
      }
    )
    const key = liveRunFoldKey('c1')
    const { unmount } = render(
      <ProcessGroup foldKey={key} live startedAt={Date.now()} hasAnswer={false} steps={[]} />
    )

    act(() => report?.([{ isIntersecting: true }]))
    expect(useProcessMarkStore.getState().visible[key]).toBe(true)
    act(() => report?.([{ isIntersecting: false }]))
    expect(useProcessMarkStore.getState().visible[key]).toBe(false)

    unmount()
    expect(disconnect).toHaveBeenCalled()
    expect(key in useProcessMarkStore.getState().visible).toBe(false)
    vi.unstubAllGlobals()
  })

  it('streams the thought under a thinking line while it is collapsed', () => {
    vi.useFakeTimers()
    const thinking = (content: string, active: boolean): ProcessStepItem => ({
      kind: 'thinking',
      id: 'k1',
      content,
      active,
    })
    const props = {
      foldKey: liveRunFoldKey('c1'),
      live: true,
      startedAt: Date.now(),
      hasAnswer: false,
    }
    const preview = () => document.querySelector('[data-thought-preview]')
    const { rerender } = render(
      <ProcessGroup
        {...props}
        steps={[thinking('Read the config first. Then compare both files', true)]}
      />
    )
    expect(preview()).toHaveTextContent('Then compare both files')
    expect(preview()).toHaveAttribute('aria-hidden', 'true')
    // In the step line's own row, which keeps its name
    const row = document.querySelector('[data-process-cluster]') as HTMLElement
    expect(row).toContainElement(preview() as HTMLElement)
    expect(screen.getByRole('button', { name: 'Thinking' })).toBe(row)

    // It follows the stream, typing the new text out at a steady pace
    // instead of showing the burst at once
    rerender(
      <ProcessGroup
        {...props}
        steps={[
          thinking('Read the config first. Then compare both files. The second one is newer', true),
        ]}
      />
    )
    expect(preview()).toHaveTextContent(/files$/)
    act(() => {
      vi.advanceTimersByTime(100)
    })
    const partial = preview()?.textContent ?? ''
    expect(partial.length).toBeGreaterThan('Read the config first. Then compare both files'.length)
    expect(partial).not.toContain('newer')
    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(preview()).toHaveTextContent(/The second one is newer$/)

    // Expanded, the full text shows instead
    const line = document.querySelector('[data-process-cluster]') as HTMLElement
    fireEvent.click(line)
    expect(preview()).not.toBeInTheDocument()
    fireEvent.click(line)
    expect(preview()).toHaveTextContent('The second one is newer')

    // Once thinking ends, the preview goes away
    rerender(
      <ProcessGroup
        {...props}
        steps={[thinking('Read the config first. Then compare both files.', false)]}
      />
    )
    expect(preview()).not.toBeInTheDocument()
  })

  it('types a large burst out within 1.5 seconds', () => {
    vi.useFakeTimers()
    const step = (content: string): ProcessStepItem[] => [
      { kind: 'thinking', id: 'k1', content, active: true },
    ]
    const props = {
      foldKey: liveRunFoldKey('c1'),
      live: true,
      startedAt: Date.now(),
      hasAnswer: false,
    }
    const preview = () => document.querySelector('[data-thought-preview]')
    const { rerender } = render(<ProcessGroup {...props} steps={step('Start.')} />)
    const burst = 'Start.' + ' word'.repeat(120) + ' end'
    rerender(<ProcessGroup {...props} steps={step(burst)} />)
    act(() => {
      vi.advanceTimersByTime(700)
    })
    expect(preview()?.textContent).not.toMatch(/end$/)
    act(() => {
      vi.advanceTimersByTime(900)
    })
    expect(preview()).toHaveTextContent(/word end$/)
  })

  it('shows no preview while a tool call runs', () => {
    render(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        startedAt={Date.now()}
        hasAnswer={false}
        steps={runSteps}
      />
    )
    expect(document.querySelector('[data-thought-preview]')).not.toBeInTheDocument()
  })

  it('keeps the spinner in front while the run works, then shows how it ended', () => {
    const { rerender } = render(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        startedAt={Date.now()}
        hasAnswer={false}
        steps={runSteps}
      />
    )
    expect(document.querySelector('[data-process-mark]')).toHaveAttribute(
      'data-process-mark',
      'running'
    )

    rerender(<ProcessGroup foldKey="m1" live={false} hasAnswer steps={runSteps} wallMs={12_000} />)
    expect(document.querySelector('[data-process-mark]')).toHaveAttribute(
      'data-process-mark',
      'completed'
    )

    rerender(
      <ProcessGroup
        foldKey="m1"
        live={false}
        outcome={{ kind: 'stopped' }}
        hasAnswer
        steps={runSteps}
        wallMs={12_000}
      />
    )
    expect(document.querySelector('[data-process-mark]')).toHaveAttribute(
      'data-process-mark',
      'canceled'
    )

    rerender(
      <ProcessGroup
        foldKey="m1"
        live={false}
        outcome={{ kind: 'failed', error: 'boom' }}
        hasAnswer
        steps={runSteps}
        wallMs={12_000}
      />
    )
    expect(document.querySelector('[data-process-mark]')).toHaveAttribute(
      'data-process-mark',
      'failed'
    )
  })

  it('expands a line in the chat, then each entry in place', async () => {
    render(
      <ProcessGroup foldKey="m1" live={false} hasAnswer={false} steps={runSteps} wallMs={49_000} />
    )

    const firstLine = document.querySelectorAll('[data-process-cluster]')[0] as HTMLElement
    expect(firstLine).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(firstLine)
    expect(firstLine).toHaveAttribute('aria-expanded', 'true')

    const list = screen.getByRole('list', { name: 'Steps' })
    // Right below the line, in time order (the thought last), only its own
    expect(firstLine.parentElement).toContainElement(list)
    const rows = list.querySelectorAll('[data-process-step]')
    expect(Array.from(rows).map((r) => r.getAttribute('data-process-step'))).toEqual([
      't1',
      't2',
      't3',
      'th1',
    ])
    expect(list.querySelector('[data-process-step="t4"]')).toBeNull()

    const search = list.querySelector('[data-process-step="t3"]') as HTMLElement
    fireEvent.click(search)
    expect(search).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(list.querySelector('[data-process-step="th1"]') as HTMLElement)
    expect(within(list).getAllByText('Group 1 done.')).toHaveLength(2)
    fireEvent.click(search)
    expect(search).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(firstLine)
    // Collapses with an animation, then unmounts
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull())
  })

  it('shows the collapsed chevron on hover only and the expanded one always', () => {
    render(
      <ProcessGroup foldKey="m1" live={false} hasAnswer={false} steps={runSteps} wallMs={49_000} />
    )

    const line = document.querySelectorAll('[data-process-cluster]')[0] as HTMLElement
    expect(line.querySelector('[data-chevron="collapsed"]')).toHaveClass(
      'opacity-0',
      'group-hover/disclosure:opacity-100'
    )
    fireEvent.click(line)
    expect(line.querySelector('[data-chevron="expanded"]')).not.toHaveClass('opacity-0')
    const row = document.querySelector('[data-process-step="t1"]') as HTMLElement
    expect(row.querySelector('[data-chevron="collapsed"]')).toHaveClass('opacity-0')
    // Entries share the line title's left edge: no indentation
    expect(screen.getByRole('list', { name: 'Steps' }).className).not.toMatch(/\bpl-/)
  })

  it('opens a single-entry line straight to its detail, with no list level', () => {
    render(
      <ProcessGroup foldKey="m1" live={false} hasAnswer={false} steps={runSteps} wallMs={49_000} />
    )

    fireEvent.click(document.querySelectorAll('[data-process-cluster]')[1] as HTMLElement)
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull()
    expect(document.querySelector('[data-process-step="t4"]')).toBeNull()
    expect(document.querySelector('[data-process-entry-detail="t4"]')).not.toBeNull()
  })

  it('keeps a line open from the live run to the saved reply', () => {
    render(
      <ProcessGroup
        foldKey={liveRunFoldKey('c1')}
        live
        startedAt={Date.now()}
        hasAnswer={false}
        steps={runSteps}
      />
    )
    fireEvent.click(document.querySelectorAll('[data-process-cluster]')[0] as HTMLElement)

    act(() => useRunFoldStore.getState().adoptLiveOverride('c1', 'saved-1'))
    expect(useRunFoldStore.getState().overrides).toEqual({ 'saved-1::t1': true })
  })

  it('folds a just-finished reply with an animation instead of mounting folded', async () => {
    useRunFoldStore.setState({ justSaved: { m1: true } })
    render(<ProcessGroup foldKey="m1" live={false} hasAnswer steps={runSteps} wallMs={49_000} />)

    // Mounts open, as the live run was
    expect(screen.getByText("I'll call 3 tools per group.")).toBeInTheDocument()
    expect(useRunFoldStore.getState().justSaved).toEqual({})
    // Then folds: the content animates closed and unmounts
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Worked for/ })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
    )
    await waitFor(() =>
      expect(screen.queryByText("I'll call 3 tools per group.")).not.toBeInTheDocument()
    )
  })

  it('marks a saved live run so its fold animates', () => {
    act(() => useRunFoldStore.getState().adoptLiveOverride('c1', 'saved-1'))
    expect(useRunFoldStore.getState().justSaved).toEqual({ 'saved-1': true })
  })

  it('folds a run with a blocked tool like any other, showing the block only inside', () => {
    useAutoReviewStore.setState({
      markers: {
        t2: {
          toolCallId: 't2',
          conversationId: 'c1',
          decisionId: 'd1',
          kind: 'denied',
          riskLevel: 'high',
          userAuthorization: null,
          rationale: null,
          durationMs: null,
          overridden: false,
        },
      },
    })
    render(
      <ProcessGroup
        foldKey="m1"
        live={false}
        hasAnswer
        steps={[toolStep(savedTool('t1', 'read')), toolStep(savedTool('t2', 'bash', 'error'))]}
        wallMs={5_000}
      />
    )

    // Folded behind the answer, with no count in the header
    const header = document.querySelector('[data-process-group] > button') as HTMLElement
    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/blocked/)).toBeNull()

    // Inside, the line names nothing either; the entry carries its status
    fireEvent.click(header)
    expect(screen.queryByText(/· \d+ blocked/)).toBeNull()
    fireEvent.click(document.querySelector('[data-process-cluster]') as HTMLElement)
    expect(screen.getAllByText(/blocked/i).length).toBeGreaterThan(0)
  })

  it('keeps a manual toggle across remounts', () => {
    const props = {
      conversationId: 'c1',
      foldKey: 'm1',
      live: false,
      hasAnswer: true,
      steps: [toolStep(savedTool('t1', 'read'))],
    }
    const { unmount } = render(<ProcessGroup {...props} />)
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    unmount()
    render(<ProcessGroup {...props} />)
    expect(screen.getByRole('button', { expanded: true })).toBeInTheDocument()
  })
})
