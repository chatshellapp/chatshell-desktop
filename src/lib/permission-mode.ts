// Permission-mode defaults, sandbox availability, and auto-review
// eligibility, shared by the chat input, the conversation settings store,
// and Settings.
//
// There is no compiled-in permissive default: a conversation without a
// chosen mode starts in the device's `default_permission_mode` setting,
// and an unset or unknown setting means `ask` (the strictest mode).
//
// `auto` resolves per model, identically on every platform: judged by the
// auto reviewer when the model is eligible, else `ask`. `ask` runs bash in
// the OS sandbox wherever one exists (escapes, file edits, and tool use
// are confirmed); without one, every command is confirmed.

import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { toast } from 'sonner'
import i18n from '@/lib/i18n'
import type { PermissionMode } from '@/types'
import { logger } from '@/lib/logger'

export const DEFAULT_PERMISSION_MODE_KEY = 'default_permission_mode'

/** The mode used when nothing else is known. */
export const FAIL_SAFE_PERMISSION_MODE: PermissionMode = 'ask'

export function parsePermissionMode(value: string | null | undefined): PermissionMode | null {
  return value === 'ask' || value === 'auto' || value === 'yolo' ? value : null
}

/** The default mode from a loaded settings map. */
export function defaultPermissionMode(settings: Record<string, string>): PermissionMode {
  return parsePermissionMode(settings[DEFAULT_PERMISSION_MODE_KEY]) ?? FAIL_SAFE_PERMISSION_MODE
}

/** Why `auto` is unavailable for a model (backend `IneligibleCause`). */
export type AutoUnavailableCause =
  | 'unauthorized'
  | 'notFound'
  | 'rateLimited'
  | 'unreachable'
  | 'rejected'
  | 'outputBudget'
  | 'noVerdict'
  | 'cancelled'

const AUTO_UNAVAILABLE_CAUSES: readonly AutoUnavailableCause[] = [
  'unauthorized',
  'notFound',
  'rateLimited',
  'unreachable',
  'rejected',
  'outputBudget',
  'noVerdict',
  'cancelled',
]

/** The i18n key (namespace `chat`) explaining why `auto` is unavailable.
 * Never the raw provider error: an unknown cause uses the generic text. */
export function autoUnavailableMessageKey(cause: string | null | undefined): string {
  return cause && (AUTO_UNAVAILABLE_CAUSES as readonly string[]).includes(cause)
    ? `permission.mode.autoUnavailableCause.${cause}`
    : 'permission.mode.autoUnavailable'
}

/** How `auto` resolves for a model (backend `get_auto_review_status`).
 * `unchecked`: the reviewer has not been probed this run; the first `auto`
 * tool call that needs it does, and `auto` stays offered until then. */
export interface AutoReviewStatus {
  resolution: 'judged' | 'ask' | 'unchecked'
  /** Why the auto reviewer is not used, when it is not: the technical
   * detail (provider error text), for hover text only. */
  reason: string | null
  /** The same as a stable cause, explained in plain words in the UI. */
  cause: AutoUnavailableCause | null
  /** The judging model (`provider/model`). */
  judge: string | null
}

/** What the UI shows for `mode`: `auto` that resolves to `ask` (no
 * eligible reviewer) shows as `ask`. Unknown status shows the requested
 * mode. */
export function displayedPermissionMode(
  mode: PermissionMode,
  status: AutoReviewStatus | null
): PermissionMode {
  return mode === 'auto' && status?.resolution === 'ask' ? 'ask' : mode
}

/** The i18n key (namespace `chat`) of a mode's one-line hint. `ask` is
 * platform-conditional: sandboxed bash runs silently and only escapes,
 * file edits, and tool use are confirmed; without a sandbox every command
 * is confirmed. `auto` in the default-mode setting uses its own key. */
export function permissionModeHintKey(mode: PermissionMode, sandboxAvailable: boolean): string {
  if (mode === 'ask' && sandboxAvailable) return 'permission.mode.askSandboxHint'
  return `permission.mode.${mode}Hint`
}

/** Ask the backend how `auto` resolves for a model, from its cache (never
 * a request to the model). `recheck` drops the cached capability result
 * first (a model change), so the next `auto` turn probes again. */
export function loadAutoReviewStatus(
  modelDbId: string,
  recheck: boolean
): Promise<AutoReviewStatus | null> {
  return invoke<AutoReviewStatus>('get_auto_review_status', { modelDbId, recheck }).catch(
    (error) => {
      logger.error('[permission-mode] get_auto_review_status failed:', error)
      return null
    }
  )
}

/** Setting key of the optional dedicated review model (a model row id);
 * unset or stale means the conversation model reviews. */
export const AUTO_REVIEW_MODEL_KEY = 'auto_review_model_id'

/** Bumped when the review model setting changes: every mounted status
 * hook asks again (the reviewer, not the chat model, changed). */
let reviewerVersion = 0
const reviewerListeners = new Set<() => void>()

/** Re-resolve the auto-review status (the review model setting changed). */
export function invalidateAutoReviewStatus(): void {
  reviewerVersion += 1
  reviewerListeners.forEach((notify) => notify())
}

/** Backend event: an `auto` turn resolved its reviewer. */
export const AUTO_REVIEW_STATUS_EVENT = 'auto-review-status-changed'

/** Payload of `AUTO_REVIEW_STATUS_EVENT` (backend `AutoReviewResolved`). */
export interface AutoReviewResolved {
  /** This turn ran the reviewer check; a cached result changes nothing. */
  probed: boolean
  resolution: 'judged' | 'ask'
  cause: AutoUnavailableCause | null
  /** The judging model (`provider/model`). */
  judge: string
  /** The judging model's id alone, as the user knows it. */
  model: string
  /** The reviewer is the review model setting; `false` when it is the
   * conversation model (no review model set). */
  dedicated: boolean
}

/** The i18n key (namespace `chat`) of the toast's reason sentence about
 * the reviewer. Causes without their own sentence (and a cancelled check,
 * which never warns) use the generic one. */
export function autoFellBackReasonKey(cause: string | null | undefined): string {
  return cause &&
    cause !== 'cancelled' &&
    (AUTO_UNAVAILABLE_CAUSES as readonly string[]).includes(cause)
    ? `permission.mode.autoFellBackCause.${cause}`
    : 'permission.mode.autoFellBackReason'
}

/** Warn when a turn's reviewer check just turned `auto` into `ask`, the
 * way the composer warns about images a model cannot read. Only a fresh
 * check warns (later turns read the cached result, and the mode selector
 * already shows Ask); a cancelled check is the user stopping the turn. */
export function notifyAutoReviewResolved(payload: AutoReviewResolved | null | undefined): void {
  if (!payload?.probed || payload.resolution !== 'ask' || payload.cause === 'cancelled') return
  // Name the reviewer and which model that is: without a review model
  // set, it is the conversation model, which users may not know reviews.
  const role = payload.dedicated ? 'dedicated' : 'conversation'
  const description = i18n.t('chat:permission.mode.autoFellBackDescription', {
    reviewer: i18n.t(`chat:permission.mode.autoFellBackReviewer.${role}`, { model: payload.model }),
    reason: i18n.t(`chat:${autoFellBackReasonKey(payload.cause)}`),
    next: i18n.t(`chat:permission.mode.autoFellBackNext.${role}`),
  })
  toast.warning(i18n.t('chat:permission.mode.autoFellBack'), { description })
}

let statusEventListening = false

/** Re-read the status whenever a turn resolves its reviewer, and warn
 * when that turned `auto` into `ask`. */
function listenForProbes(): void {
  if (statusEventListening) return
  statusEventListening = true
  listen<AutoReviewResolved>(AUTO_REVIEW_STATUS_EVENT, (event) => {
    invalidateAutoReviewStatus()
    notifyAutoReviewResolved(event.payload)
  }).catch((error) => {
    statusEventListening = false
    logger.error('[permission-mode] auto-review status listener failed:', error)
  })
}

/** React hook: auto-review status of the selected model (`null` until
 * known). Only reads the backend's cache, so it never sends anything to
 * the model; the reviewer is probed by the first `auto` tool call that
 * needs it, which re-reads the status here. Selecting a model looked at
 * before drops its cached result (re-probed on its next `auto` turn). A
 * change of the review model setting asks again
 * (`invalidateAutoReviewStatus`). */
export function useAutoReviewStatus(modelDbId: string | null | undefined): AutoReviewStatus | null {
  const [status, setStatus] = useState<AutoReviewStatus | null>(null)
  const [previous, setPrevious] = useState<string | null | undefined>(modelDbId)
  const [version, setVersion] = useState(reviewerVersion)
  if (previous !== modelDbId) {
    setPrevious(modelDbId)
    setStatus(null)
  }
  useEffect(() => {
    listenForProbes()
    const notify = () => setVersion(reviewerVersion)
    reviewerListeners.add(notify)
    return () => {
      reviewerListeners.delete(notify)
    }
  }, [])
  useEffect(() => {
    if (!modelDbId) return
    let active = true
    // Only a switch to another model rechecks; a status refresh or a
    // remount with the same model reads the cache as it is.
    const recheck = modelDbId !== lastSelectedModel && changedModels.has(modelDbId)
    lastSelectedModel = modelDbId
    changedModels.add(modelDbId)
    void loadAutoReviewStatus(modelDbId, recheck).then((value) => {
      if (active) setStatus(value)
    })
    return () => {
      active = false
    }
  }, [modelDbId, version])
  return status
}

/** Models already looked at this run: a later selection is a model change
 * and drops the cached result. */
const changedModels = new Set<string>()

/** The model the status was last read for. */
let lastSelectedModel: string | null = null

/** OS sandbox backend of this machine, as reported by the backend. */
export interface SandboxStatus {
  available: boolean
  backend: 'seatbelt' | 'bubblewrap' | 'mxc' | null
}

const UNAVAILABLE: SandboxStatus = { available: false, backend: null }

let sandboxStatus: Promise<SandboxStatus> | null = null

/** This machine's sandbox status (asked once per app run). */
export function loadSandboxStatus(): Promise<SandboxStatus> {
  if (!sandboxStatus) {
    sandboxStatus = invoke<SandboxStatus>('get_sandbox_status').catch((error) => {
      logger.error('[permission-mode] get_sandbox_status failed:', error)
      return UNAVAILABLE
    })
  }
  return sandboxStatus
}

/** Whether this machine has an OS sandbox. */
export function loadSandboxAvailable(): Promise<boolean> {
  return loadSandboxStatus().then((status) => status.available)
}

/** Test hook: forget the cached sandbox status. */
export function resetSandboxStatusForTests(): void {
  sandboxStatus = null
}

/** React hook: full sandbox status (`null` until known). */
export function useSandboxStatus(): SandboxStatus | null {
  const [status, setStatus] = useState<SandboxStatus | null>(null)
  useEffect(() => {
    let active = true
    void loadSandboxStatus().then((value) => {
      if (active) setStatus(value)
    })
    return () => {
      active = false
    }
  }, [])
  return status
}

/** React hook: sandbox availability (false until known). */
export function useSandboxAvailable(): boolean {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    let active = true
    void loadSandboxAvailable().then((value) => {
      if (active) setAvailable(value)
    })
    return () => {
      active = false
    }
  }, [])
  return available
}
