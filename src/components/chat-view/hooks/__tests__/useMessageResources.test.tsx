import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { logger } from '@/lib/logger'
import { useMessageResources } from '../useMessageResources'
import { unconfirmedMessageIds, useMessageStore } from '@/stores/message'
import type { Message, MessageResources } from '@/types'
import { primeMessageResources } from '@/lib/primed-message-resources'

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

const NOW = '2026-01-01T00:00:00Z'

function makeMessage(id: string): Message {
  return { id, sender_type: 'user', content: `content ${id}`, created_at: NOW }
}

const m1 = makeMessage('m1')
const m2 = makeMessage('m2')
const m3 = makeMessage('m3')

const resourcesFor = (id: string): MessageResources => ({
  attachments: [
    {
      type: 'file',
      id: `att-${id}`,
      file_name: 'a.txt',
      file_size: 1,
      mime_type: 'text/plain',
      storage_path: `/store/${id}.txt`,
      content_hash: 'h',
      created_at: NOW,
    },
  ],
  contexts: [],
  steps: [],
})

interface HookProps {
  messages: Message[]
  attachmentStatus: string
  attachmentRefreshKey: number
  resolvedIds?: { current: Set<string> }
}

function renderResources(props: Partial<HookProps> = {}) {
  const initial: HookProps = {
    messages: [],
    attachmentStatus: 'idle',
    attachmentRefreshKey: 0,
    ...props,
  }
  return renderHook((next: HookProps = initial) => useMessageResources(next), {
    initialProps: initial,
  })
}

describe('useMessageResources', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(invoke).mockResolvedValue({})
  })

  it('drops the in-memory attachments once the stored ones are fetched', async () => {
    const msg = { ...makeMessage('m1'), conversation_id: 'conv-r' }
    useMessageStore.getState().getConversationState('conv-r')
    useMessageStore.setState((s) => {
      s.conversationStates['conv-r'].localAttachments.m1 = [
        { id: 'local-m1-file-0', name: 'a.txt', mimeType: 'text/plain', size: 1, content: 'a' },
      ]
    })
    vi.mocked(invoke).mockResolvedValue({ m1: resourcesFor('m1') })

    renderResources({ messages: [msg] })

    await waitFor(() =>
      expect(useMessageStore.getState().getConversationState('conv-r').localAttachments).toEqual({})
    )
  })

  it('waits for an optimistic message to be stored before fetching its resources', async () => {
    unconfirmedMessageIds.add('m1')
    const { rerender } = renderResources({ messages: [m1] })
    await Promise.resolve()
    expect(invoke).not.toHaveBeenCalled()

    // Confirmed: the stored row replaces it, so the window array changes
    unconfirmedMessageIds.delete('m1')
    rerender({ messages: [{ ...m1 }], attachmentStatus: 'idle', attachmentRefreshKey: 0 })
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('get_message_resources_batch', { messageIds: ['m1'] })
    )
  })

  it('shows a primed reply from its first render without fetching it', async () => {
    const primed = resourcesFor('m2')
    primeMessageResources('m2', primed)
    primeMessageResources('m3', null)
    const resolvedIds = { current: new Set<string>() }

    const { result } = renderResources({ messages: [m1, m2, m3], resolvedIds })

    expect(result.current.m2).toBe(primed)
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
    expect(invoke).toHaveBeenCalledWith('get_message_resources_batch', { messageIds: ['m1'] })
    // Adopted into state: the same object, and resolved
    expect(result.current.m2).toBe(primed)
    expect(result.current.m3).toBeUndefined()
    expect(resolvedIds.current.has('m2')).toBe(true)
    expect(resolvedIds.current.has('m3')).toBe(true)
  })

  it('fetches nothing for an empty message window', () => {
    renderResources()

    expect(invoke).not.toHaveBeenCalled()
  })

  it('bulk-fetches resources for every message on first load', async () => {
    vi.mocked(invoke).mockResolvedValue({ m1: resourcesFor('m1') })
    const { result } = renderResources({ messages: [m1, m2] })

    await waitFor(() => expect(result.current.m1).toEqual(resourcesFor('m1')))
    expect(invoke).toHaveBeenCalledWith('get_message_resources_batch', {
      messageIds: ['m1', 'm2'],
    })
    expect(result.current.m2).toBeUndefined()
  })

  it('caches resolved and known-empty messages across identical windows', async () => {
    vi.mocked(invoke).mockResolvedValue({ m1: resourcesFor('m1') })
    const { result, rerender } = renderResources({ messages: [m1, m2] })
    await waitFor(() => expect(result.current.m1).toBeDefined())
    expect(invoke).toHaveBeenCalledTimes(1)

    // Same ids, new array identity: m1 is cached, m2 is known empty
    rerender({ messages: [m1, m2], attachmentStatus: 'idle', attachmentRefreshKey: 0 })
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
  })

  it('fetches only newly appended messages', async () => {
    vi.mocked(invoke).mockResolvedValue({})
    const { rerender } = renderResources({ messages: [m1] })
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))

    rerender({ messages: [m1, m2, m3], attachmentStatus: 'idle', attachmentRefreshKey: 0 })
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2))

    expect(vi.mocked(invoke).mock.calls[1][1]).toEqual({
      messageIds: ['m2', 'm3'],
    })
  })

  it('re-fetches the latest message when attachment processing completes', async () => {
    vi.mocked(invoke).mockResolvedValue({})
    const { rerender } = renderResources({ messages: [m1, m2] })
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))

    rerender({ messages: [m1, m2], attachmentStatus: 'complete', attachmentRefreshKey: 0 })
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2))

    expect(vi.mocked(invoke).mock.calls[1][1]).toEqual({ messageIds: ['m2'] })
  })

  it('re-resolves everything when the refresh key is bumped', async () => {
    vi.mocked(invoke).mockResolvedValue({})
    const { rerender } = renderResources({ messages: [m1, m2] })
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))

    rerender({ messages: [m1, m2], attachmentStatus: 'idle', attachmentRefreshKey: 1 })
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2))

    expect(vi.mocked(invoke).mock.calls[1][1]).toEqual({ messageIds: ['m1', 'm2'] })
  })

  it('keeps previous resources when the batch fetch fails', async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ m1: resourcesFor('m1') })
    const { result, rerender } = renderResources({ messages: [m1] })
    await waitFor(() => expect(result.current.m1).toBeDefined())

    vi.mocked(invoke).mockRejectedValueOnce(new Error('db locked'))
    rerender({ messages: [m1, m2], attachmentStatus: 'idle', attachmentRefreshKey: 0 })
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2))

    expect(result.current.m1).toEqual(resourcesFor('m1'))
    expect(result.current.m2).toBeUndefined()
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to fetch message resources (batch)',
      expect.any(Error)
    )
  })
  it('reports fetched ids as resolved, found or empty, after they render', async () => {
    vi.mocked(invoke).mockResolvedValue({ m1: resourcesFor('m1') })
    const resolvedIds = { current: new Set<string>() }
    const { result } = renderResources({ messages: [m1, m2], resolvedIds })

    await waitFor(() => expect(result.current.m1).toBeDefined())
    expect([...resolvedIds.current].sort()).toEqual(['m1', 'm2'])
  })

  it('reports ids as resolved when the fetch fails, so nothing waits forever', async () => {
    vi.mocked(invoke).mockRejectedValue(new Error('ipc down'))
    const resolvedIds = { current: new Set<string>() }
    renderResources({ messages: [m1], resolvedIds })

    await waitFor(() => expect(resolvedIds.current.has('m1')).toBe(true))
  })
})
