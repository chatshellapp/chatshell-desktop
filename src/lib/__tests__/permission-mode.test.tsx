import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import {
  autoUnavailableMessageKey,
  displayedPermissionMode,
  autoFellBackReasonKey,
  invalidateAutoReviewStatus,
  notifyAutoReviewResolved,
  permissionModeHintKey,
  useAutoReviewStatus,
  type AutoReviewStatus,
} from '../permission-mode'

const invoke = vi.fn()

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}))

type EventHandler = (event: { payload: unknown }) => void
const eventHandlers = new Map<string, EventHandler>()

vi.mock('@tauri-apps/api/event', () => ({
  listen: (event: string, handler: EventHandler) => {
    eventHandlers.set(event, handler)
    return Promise.resolve(() => {})
  },
}))

const toastWarning = vi.fn()

vi.mock('sonner', () => ({
  toast: { warning: (...args: unknown[]) => toastWarning(...args) },
}))

// Renders the key and its options, so a test can see how the text is
// composed.
vi.mock('@/lib/i18n', () => ({
  default: {
    t: (key: string, options?: Record<string, unknown>) =>
      options ? JSON.stringify({ key, ...options }) : JSON.stringify({ key }),
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

const judged: AutoReviewStatus = {
  resolution: 'judged',
  reason: null,
  cause: null,
  judge: 'openai/gpt',
}
const unchecked: AutoReviewStatus = {
  resolution: 'unchecked',
  reason: null,
  cause: null,
  judge: 'lmstudio/qwen',
}
const ask: AutoReviewStatus = {
  resolution: 'ask',
  reason: 'The model did not return a structured verdict.',
  cause: 'noVerdict',
  judge: 'ollama/tiny',
}

describe('displayedPermissionMode', () => {
  it('shows auto unless it resolves to ask, on every platform', () => {
    expect(displayedPermissionMode('auto', judged)).toBe('auto')
    expect(displayedPermissionMode('auto', ask)).toBe('ask')
    // Unknown yet, or not probed yet: the requested mode.
    expect(displayedPermissionMode('auto', null)).toBe('auto')
    expect(displayedPermissionMode('auto', unchecked)).toBe('auto')
    expect(displayedPermissionMode('yolo', ask)).toBe('yolo')
  })
})

describe('permissionModeHintKey', () => {
  it('describes ask by platform and leaves the other modes alone', () => {
    expect(permissionModeHintKey('ask', true)).toBe('permission.mode.askSandboxHint')
    expect(permissionModeHintKey('ask', false)).toBe('permission.mode.askHint')
    expect(permissionModeHintKey('auto', true)).toBe('permission.mode.autoHint')
    expect(permissionModeHintKey('yolo', false)).toBe('permission.mode.yoloHint')
  })
})

describe('useAutoReviewStatus', () => {
  beforeEach(() => {
    invoke.mockReset()
    toastWarning.mockReset()
  })

  it('asks the backend per model and re-checks on a model change', async () => {
    invoke.mockResolvedValue(judged)
    const { result, rerender } = renderHook(({ model }) => useAutoReviewStatus(model), {
      initialProps: { model: 'model-a' as string | null },
    })
    await waitFor(() => expect(result.current).toEqual(judged))
    expect(invoke).toHaveBeenLastCalledWith('get_auto_review_status', {
      modelDbId: 'model-a',
      recheck: false,
    })
    invoke.mockResolvedValue(ask)
    rerender({ model: 'model-b' })
    await waitFor(() => expect(result.current).toEqual(ask))
    // Back to a model already seen: a model change drops its cached result.
    invoke.mockResolvedValue(judged)
    rerender({ model: 'model-a' })
    await waitFor(() =>
      expect(invoke).toHaveBeenLastCalledWith('get_auto_review_status', {
        modelDbId: 'model-a',
        recheck: true,
      })
    )
    rerender({ model: null })
    expect(result.current).toBeNull()
  })

  it('asks again when the review model setting changes', async () => {
    invoke.mockResolvedValue(judged)
    const { result } = renderHook(() => useAutoReviewStatus('model-r'))
    await waitFor(() => expect(result.current).toEqual(judged))
    const calls = invoke.mock.calls.length
    invoke.mockResolvedValue(ask)
    invalidateAutoReviewStatus()
    await waitFor(() => expect(result.current).toEqual(ask))
    expect(invoke.mock.calls.length).toBe(calls + 1)
    // Same model: a refresh never drops the cached result.
    expect(invoke).toHaveBeenLastCalledWith('get_auto_review_status', {
      modelDbId: 'model-r',
      recheck: false,
    })
  })

  it('reads the status again when a turn finishes probing the reviewer', async () => {
    invoke.mockResolvedValue(unchecked)
    const { result } = renderHook(() => useAutoReviewStatus('model-p'))
    await waitFor(() => expect(result.current).toEqual(unchecked))
    invoke.mockResolvedValue(ask)
    eventHandlers.get('auto-review-status-changed')?.({
      payload: {
        probed: true,
        resolution: 'ask',
        cause: 'unreachable',
        judge: 'lmstudio/qwen',
        model: 'qwen',
        dedicated: false,
      },
    })
    await waitFor(() => expect(result.current).toEqual(ask))
    expect(toastWarning).toHaveBeenCalledTimes(1)
    expect(toastWarning.mock.calls[0][0]).toBe(
      JSON.stringify({ key: 'chat:permission.mode.autoFellBack' })
    )
    expect(invoke).toHaveBeenLastCalledWith('get_auto_review_status', {
      modelDbId: 'model-p',
      recheck: false,
    })
  })

  it('does not drop the cached result when remounted with the same model', async () => {
    invoke.mockResolvedValue(judged)
    const first = renderHook(() => useAutoReviewStatus('model-m'))
    await waitFor(() => expect(first.result.current).toEqual(judged))
    first.unmount()
    const second = renderHook(() => useAutoReviewStatus('model-m'))
    await waitFor(() => expect(second.result.current).toEqual(judged))
    expect(invoke).toHaveBeenLastCalledWith('get_auto_review_status', {
      modelDbId: 'model-m',
      recheck: false,
    })
  })

  it('treats a failed status call as unknown', async () => {
    invoke.mockImplementation(() => Promise.reject(new Error('offline')))
    const { result } = renderHook(() => useAutoReviewStatus('model-z'))
    await waitFor(() => expect(invoke).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(result.current).toBeNull()
  })
})

describe('notifyAutoReviewResolved', () => {
  beforeEach(() => {
    toastWarning.mockReset()
  })

  const failed = {
    probed: true,
    resolution: 'ask' as const,
    cause: 'unreachable' as const,
    judge: 'ollama/gemma4:e4b-mlx',
    model: 'gemma4:e4b-mlx',
    dedicated: false,
  }

  it('names the conversation model as the reviewer when no review model is set', () => {
    notifyAutoReviewResolved(failed)
    expect(toastWarning).toHaveBeenCalledTimes(1)
    const [title, { description }] = toastWarning.mock.calls[0]
    expect(title).toBe(JSON.stringify({ key: 'chat:permission.mode.autoFellBack' }))
    expect(JSON.parse(description)).toEqual({
      key: 'chat:permission.mode.autoFellBackDescription',
      reviewer: JSON.stringify({
        key: 'chat:permission.mode.autoFellBackReviewer.conversation',
        model: 'gemma4:e4b-mlx',
      }),
      reason: JSON.stringify({ key: 'chat:permission.mode.autoFellBackCause.unreachable' }),
      next: JSON.stringify({ key: 'chat:permission.mode.autoFellBackNext.conversation' }),
    })
  })

  it('names the review model when one is set', () => {
    notifyAutoReviewResolved({ ...failed, dedicated: true, cause: 'noVerdict' })
    const description = JSON.parse(toastWarning.mock.calls[0][1].description)
    expect(JSON.parse(description.reviewer).key).toBe(
      'chat:permission.mode.autoFellBackReviewer.dedicated'
    )
    expect(JSON.parse(description.reason).key).toBe(
      'chat:permission.mode.autoFellBackCause.noVerdict'
    )
    expect(JSON.parse(description.next).key).toBe('chat:permission.mode.autoFellBackNext.dedicated')
  })

  it('stays quiet for a cached result, an eligible reviewer, or a cancelled check', () => {
    notifyAutoReviewResolved({ ...failed, probed: false })
    notifyAutoReviewResolved({ ...failed, resolution: 'judged', cause: null })
    notifyAutoReviewResolved({ ...failed, cause: 'cancelled' })
    notifyAutoReviewResolved(null)
    expect(toastWarning).not.toHaveBeenCalled()
  })

  it('uses the generic reason for an unknown cause', () => {
    expect(autoFellBackReasonKey('somethingNew')).toBe('permission.mode.autoFellBackReason')
    expect(autoFellBackReasonKey(null)).toBe('permission.mode.autoFellBackReason')
    expect(autoFellBackReasonKey('rateLimited')).toBe(
      'permission.mode.autoFellBackCause.rateLimited'
    )
  })
})

describe('autoUnavailableMessageKey', () => {
  it('maps a known cause to its message and never to the raw reason', () => {
    expect(autoUnavailableMessageKey('unauthorized')).toBe(
      'permission.mode.autoUnavailableCause.unauthorized'
    )
    expect(autoUnavailableMessageKey(null)).toBe('permission.mode.autoUnavailable')
    expect(autoUnavailableMessageKey('somethingNew')).toBe('permission.mode.autoUnavailable')
  })
})
