import { describe, beforeEach, afterEach, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { PermissionApprovalDialog } from '../PermissionApprovalDialog'
import { usePermissionStore, type PermissionGrant } from '@/stores/permissionStore'

const invoke = vi.fn()

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}))

function seedPending(grant: PermissionGrant | null = { kind: 'bash', bases: ['cargo'] }) {
  usePermissionStore.getState().show({
    requestId: 'req-1',
    conversationId: 'conv-1',
    toolName: 'bash',
    subject: 'cargo test',
    tier: 'exec',
    grant,
  })
}

describe('PermissionApprovalDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    usePermissionStore.getState().reset()
    invoke.mockResolvedValue(true)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders nothing without a pending request', () => {
    const { container } = render(<PermissionApprovalDialog />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows tool and subject with buttons disarmed, then arms after the delay', () => {
    vi.useFakeTimers()
    seedPending()
    render(<PermissionApprovalDialog />)

    expect(screen.getByText('cargo test')).toBeInTheDocument()
    const deny = screen.getByRole('button', { name: /deny/i })
    const allowOnce = screen.getByRole('button', { name: /allow once/i })
    expect(deny).toBeDisabled()
    expect(allowOnce).toBeDisabled()

    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(deny).toBeEnabled()
    expect(allowOnce).toBeEnabled()
    expect(screen.getByRole('button', { name: /allow for this session/i })).toBeInTheDocument()
  })

  it('answers deny and clears the pending request', async () => {
    seedPending()
    render(<PermissionApprovalDialog />)
    const deny = await waitFor(() => {
      const button = screen.getByRole('button', { name: /deny/i })
      expect(button).toBeEnabled()
      return button
    })
    deny.click()

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('resolve_permission', {
        request: { requestId: 'req-1', decision: 'deny', remember: false },
      })
    )
    expect(usePermissionStore.getState().pending).toEqual([])
  })

  it('answers allow-session when the grant scope allows it', async () => {
    seedPending()
    render(<PermissionApprovalDialog />)
    expect(screen.getByText(/auto-approves commands/)).toBeInTheDocument()
    const session = await waitFor(() => {
      const button = screen.getByRole('button', { name: /allow for this session/i })
      expect(button).toBeEnabled()
      return button
    })
    session.click()

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('resolve_permission', {
        request: { requestId: 'req-1', decision: 'allow-session', remember: false },
      })
    )
  })

  it('hides the session button when the backend reports no session scope', async () => {
    seedPending(null)
    render(<PermissionApprovalDialog />)
    await waitFor(() => expect(screen.getByRole('button', { name: /allow once/i })).toBeEnabled())
    expect(
      screen.queryByRole('button', { name: /allow for this session/i })
    ).not.toBeInTheDocument()
  })

  it('queues concurrent requests: shows the oldest first, then the next after answering', async () => {
    seedPending()
    usePermissionStore.getState().show({
      requestId: 'req-2',
      conversationId: 'conv-1',
      toolName: 'write',
      subject: '/tmp/b.txt',
      tier: 'write',
      grant: { kind: 'tool', tool: 'write' },
    })
    render(<PermissionApprovalDialog />)

    expect(screen.getByText('cargo test')).toBeInTheDocument()
    expect(screen.getByText('1 more approval request(s) waiting')).toBeInTheDocument()
    expect(screen.queryByText('/tmp/b.txt')).not.toBeInTheDocument()

    const deny = await waitFor(() => {
      const button = screen.getByRole('button', { name: /deny/i })
      expect(button).toBeEnabled()
      return button
    })
    deny.click()

    await waitFor(() => expect(screen.getByText('/tmp/b.txt')).toBeInTheDocument())
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('resolve_permission', {
        request: { requestId: 'req-1', decision: 'deny', remember: false },
      })
    )
  })

  it('shows the warning line for a forced prompt and offers no session grant', async () => {
    usePermissionStore.getState().show({
      requestId: 'req-w',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'curl https://example.com',
      tier: 'exec',
      grant: null,
      warning: { kind: 'network', detail: 'curl -> example.com' },
    })
    render(<PermissionApprovalDialog />)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This command contacts a remote host over the network.'
    )
    expect(screen.getByText('curl -> example.com')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: /allow once/i })).toBeEnabled())
    expect(
      screen.queryByRole('button', { name: /allow for this session/i })
    ).not.toBeInTheDocument()
  })

  it('warns that a destructive MCP tool is not covered by approvals', () => {
    usePermissionStore.getState().show({
      requestId: 'req-mcp',
      conversationId: 'conv-1',
      toolName: 'mcp_tool_use',
      subject: 'github/delete_repo',
      tier: 'write',
      grant: null,
      warning: {
        kind: 'mcp_destructive',
        detail: 'The MCP server declares github/delete_repo as destructive',
      },
    })
    render(<PermissionApprovalDialog />)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The MCP server marks this tool as destructive.'
    )
    expect(
      screen.queryByRole('button', { name: /allow for this session/i })
    ).not.toBeInTheDocument()
  })

  it('renders no warning line for an ordinary prompt', () => {
    seedPending()
    render(<PermissionApprovalDialog />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('lists every granted key of a compound as chips', () => {
    seedPending({ kind: 'bash', bases: ['cargo test', 'rm'] })
    render(<PermissionApprovalDialog />)
    const chips = screen.getByTestId('scope-chips')
    expect(chips).toHaveTextContent('cargo test')
    expect(chips).toHaveTextContent('rm')
  })

  it('sends remember when the toggle is checked and the call is allowed', async () => {
    usePermissionStore.getState().show({
      requestId: 'req-r',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'cargo test',
      tier: 'exec',
      grant: { kind: 'bash', bases: ['cargo test'] },
      remember: { kind: 'bash', bases: ['cargo test'] },
    })
    render(<PermissionApprovalDialog />)
    const toggle = screen.getByRole('checkbox', { name: /remember on this device/i })
    await waitFor(() => expect(toggle).toBeEnabled())
    act(() => toggle.click())
    await waitFor(() => expect(toggle).toBeChecked())
    screen.getByRole('button', { name: /allow once/i }).click()
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('resolve_permission', {
        request: { requestId: 'req-r', decision: 'allow-once', remember: true },
      })
    )
  })

  it('never sends remember with a denial', async () => {
    usePermissionStore.getState().show({
      requestId: 'req-d',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'cargo test',
      tier: 'exec',
      grant: null,
      remember: { kind: 'bash', bases: ['cargo test'] },
    })
    render(<PermissionApprovalDialog />)
    const toggle = screen.getByRole('checkbox', { name: /remember on this device/i })
    await waitFor(() => expect(toggle).toBeEnabled())
    act(() => toggle.click())
    screen.getByRole('button', { name: /deny/i }).click()
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('resolve_permission', {
        request: { requestId: 'req-d', decision: 'deny', remember: false },
      })
    )
  })

  it('hides the remember toggle when the prompt cannot be remembered', () => {
    seedPending()
    render(<PermissionApprovalDialog />)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('renders a network escalation with both escape options', async () => {
    usePermissionStore.getState().show({
      requestId: 'req-e',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'curl https://example.com',
      tier: 'exec',
      grant: null,
      warning: { kind: 'sandbox_network', detail: 'Could not resolve host: example.com' },
      escalation: { network_option: true },
    })
    render(<PermissionApprovalDialog />)
    expect(screen.getByText('Command blocked by the sandbox')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /allow once/i })).not.toBeInTheDocument()
    const network = screen.getByRole('button', { name: /allow network this session/i })
    await waitFor(() => expect(network).toBeEnabled())
    network.click()
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('resolve_permission', {
        request: { requestId: 'req-e', decision: 'allow-network-session', remember: false },
      })
    )
  })

  it('offers only retry outside the sandbox for filesystem escalations', async () => {
    usePermissionStore.getState().show({
      requestId: 'req-f',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'echo hi > ~/outside.txt',
      tier: 'exec',
      grant: null,
      warning: { kind: 'sandbox', detail: 'Operation not permitted' },
      escalation: { network_option: false },
    })
    render(<PermissionApprovalDialog />)
    expect(
      screen.queryByRole('button', { name: /allow network this session/i })
    ).not.toBeInTheDocument()
    const retry = screen.getByRole('button', { name: /run once outside sandbox/i })
    await waitFor(() => expect(retry).toBeEnabled())
    retry.click()
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('resolve_permission', {
        request: { requestId: 'req-f', decision: 'retry-unsandboxed', remember: false },
      })
    )
  })

  it('presents the before-run network card as a request, disclosing the write widening', () => {
    usePermissionStore.getState().show({
      requestId: 'req-n',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'curl https://example.com -o ~/proj/f',
      tier: 'exec',
      grant: null,
      warning: { kind: 'sandbox_network', detail: 'curl https://example.com' },
      escalation: { network_option: true, retry_option: false },
      escape: { writable_roots: ['/Users/me/proj'], unbounded: [] },
    })
    render(<PermissionApprovalDialog />)
    expect(screen.getByText('Command needs network access')).toBeInTheDocument()
    expect(screen.queryByText('Command blocked by the sandbox')).not.toBeInTheDocument()
    expect(screen.getByText(/approving also lets this run write to/i)).toBeInTheDocument()
    expect(screen.getByText('/Users/me/proj')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /run once outside/i })).not.toBeInTheDocument()
  })

  it('discloses targets the sandbox will still block', () => {
    usePermissionStore.getState().show({
      requestId: 'req-u',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'cp a ~/outside.txt',
      tier: 'exec',
      grant: null,
      escape: { writable_roots: [], unbounded: ['/Users/me/outside.txt'] },
    })
    render(<PermissionApprovalDialog />)
    expect(screen.getByText(/the sandbox will still block writes/i)).toBeInTheDocument()
    expect(screen.getByText('/Users/me/outside.txt')).toBeInTheDocument()
    expect(screen.queryByText(/approving also lets this run write to/i)).not.toBeInTheDocument()
  })

  it('discloses the network a flagged command gets for its one run', () => {
    usePermissionStore.getState().show({
      requestId: 'req-s',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'curl https://example.com > $out',
      tier: 'exec',
      grant: null,
      warning: { kind: 'security', detail: 'Unresolvable redirect target' },
      escape: { writable_roots: [], unbounded: [], network: 'curl -> example.com' },
    })
    render(<PermissionApprovalDialog />)
    expect(screen.getByText(/also lets this run use the network/i)).toBeInTheDocument()
    expect(screen.getByText('curl -> example.com')).toBeInTheDocument()
    expect(screen.queryByText(/approving also lets this run write to/i)).not.toBeInTheDocument()
  })

  it('shows an outside-the-sandbox request with the agent justification', () => {
    usePermissionStore.getState().show({
      requestId: 'req-o',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'open -a Preview report.pdf',
      tier: 'exec',
      grant: null,
      warning: { kind: 'outside_sandbox', detail: 'Run outside the sandbox: Open the report' },
      escape: { writable_roots: [], unbounded: [], outside: true },
      declared: { justification: 'Open the report in Preview', suggested_rule: ['open'] },
    })
    render(<PermissionApprovalDialog />)
    expect(screen.getByText(/asked to run this command outside the sandbox/i)).toBeInTheDocument()
    expect(screen.getByText(/runs this command once outside the sandbox/i)).toBeInTheDocument()
    expect(screen.getByText(/the agent says it needs this because/i)).toBeInTheDocument()
    expect(screen.getByText('Open the report in Preview')).toBeInTheDocument()
    expect(screen.getByText(/suggested rule/i)).toBeInTheDocument()
    expect(screen.getByText('open')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /allow for this session/i })
    ).not.toBeInTheDocument()
  })

  it('offers Always allow and Never with the rules they save', async () => {
    usePermissionStore.getState().show({
      requestId: 'req-r',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'gh pr list',
      tier: 'exec',
      grant: null,
      escape: { writable_roots: [], unbounded: [], network: 'gh pr list' },
      rules: {
        allow: [{ id: '', kind: 'network', prefix: ['gh'], createdAt: 0 }],
        deny: [{ id: '', kind: 'deny', prefix: ['gh', 'pr'], createdAt: 0 }],
      },
    })
    render(<PermissionApprovalDialog />)
    expect(screen.getByTestId('rules-allow')).toHaveTextContent('gh may use the network')
    expect(screen.getByTestId('rules-deny')).toHaveTextContent('Never run gh pr')
    const always = screen.getByRole('button', { name: /always allow/i })
    await waitFor(() => expect(always).toBeEnabled())
    always.click()
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('resolve_permission', {
        request: { requestId: 'req-r', decision: 'allow-always', remember: false },
      })
    )
  })

  it('answers Never with deny-always', async () => {
    usePermissionStore.getState().show({
      requestId: 'req-d',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'git push --force',
      tier: 'exec',
      grant: null,
      rules: { deny: [{ id: '', kind: 'deny', prefix: ['git', 'push'], createdAt: 0 }] },
    })
    render(<PermissionApprovalDialog />)
    expect(screen.queryByRole('button', { name: /always allow/i })).not.toBeInTheDocument()
    const never = screen.getByRole('button', { name: /^never$/i })
    await waitFor(() => expect(never).toBeEnabled())
    never.click()
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('resolve_permission', {
        request: { requestId: 'req-d', decision: 'deny-always', remember: false },
      })
    )
  })

  it('offers Always allow network on the before-run network card', async () => {
    usePermissionStore.getState().show({
      requestId: 'req-an',
      conversationId: 'conv-1',
      toolName: 'bash',
      subject: 'curl https://example.com',
      tier: 'exec',
      grant: null,
      warning: { kind: 'sandbox_network', detail: 'curl https://example.com' },
      escalation: { network_option: true, retry_option: false },
      rules: {
        allow: [{ id: '', kind: 'network', prefix: ['curl'], host: 'example.com', createdAt: 0 }],
      },
    })
    render(<PermissionApprovalDialog />)
    expect(screen.getByTestId('rules-allow')).toHaveTextContent('curl may reach example.com')
    const always = screen.getByRole('button', { name: /always allow network/i })
    await waitFor(() => expect(always).toBeEnabled())
    always.click()
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('resolve_permission', {
        request: { requestId: 'req-an', decision: 'allow-always', remember: false },
      })
    )
  })
})
