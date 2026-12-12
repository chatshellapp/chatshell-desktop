import { useState, useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { Message, MessageResources } from '@/types'
import { logger } from '@/lib/logger'
import { unconfirmedMessageIds, useMessageStore } from '@/stores/message'
import { peekPrimedResources, takePrimedResources } from '@/lib/primed-message-resources'

interface UseMessageResourcesOptions {
  messages: Message[]
  attachmentStatus: string
  attachmentRefreshKey: number
  /** Ids whose resources have resolved (found, known empty, or failed).
   * The transcript stays hidden on open until the window has resolved, so a
   * reply never shows its raw text and then swaps to its folded process. */
  resolvedIds?: MutableRefObject<Set<string>>
}

export function useMessageResources({
  messages,
  attachmentStatus,
  attachmentRefreshKey,
  resolvedIds,
}: UseMessageResourcesOptions) {
  // Store resources for each message (keyed by message id)
  // Contains { attachments, contexts, steps } for each message
  const [messageResources, setMessageResources] = useState<Record<string, MessageResources>>({})
  const lastRefreshKeyRef = useRef<number | null>(null)
  // Message ids already fetched that turned out to have no resources; avoids
  // re-querying them on every effect run (R4.2).
  const checkedEmptyRef = useRef<Set<string>>(new Set())
  // Fetched ids waiting for their render to commit; they become resolved in
  // the layout effect below, so "resolved" never precedes the rows showing
  // their resources.
  const pendingResolvedRef = useRef<string[]>([])
  const [resolveTick, setResolveTick] = useState(0)
  useLayoutEffect(() => {
    if (!resolvedIds || pendingResolvedRef.current.length === 0) return
    for (const id of pendingResolvedRef.current) resolvedIds.current.add(id)
    pendingResolvedRef.current = []
  }, [resolveTick, resolvedIds])

  // Fetch resources (attachments, contexts, steps) for messages
  // Re-run when attachmentStatus changes to 'complete' or attachmentRefreshKey changes
  useEffect(() => {
    // A refresh-key bump means storage_paths were just repaired by a blob
    // pass (fetch-on-open rewrites iOS-authored absolute paths) — cached
    // resources may hold stale foreign paths, so re-resolve EVERYTHING,
    // not just the latest message (real-device 2026-08-28).
    const refreshAll =
      lastRefreshKeyRef.current !== null && lastRefreshKeyRef.current !== attachmentRefreshKey
    lastRefreshKeyRef.current = attachmentRefreshKey
    if (refreshAll) {
      checkedEmptyRef.current.clear()
    }

    const fetchResources = async () => {
      const lastMessage = messages[messages.length - 1]
      const idsToFetch: string[] = []
      // A just-saved reply arrives with its resources already fetched
      const adopted: Record<string, MessageResources> = {}
      for (const msg of messages) {
        const primedValue = takePrimedResources(msg.id)
        if (primedValue === undefined) continue
        if (primedValue) adopted[msg.id] = primedValue
        else checkedEmptyRef.current.add(msg.id)
        resolvedIds?.current.add(msg.id)
      }
      if (Object.keys(adopted).length > 0) {
        setMessageResources((prev) => ({ ...prev, ...adopted }))
      }
      for (const msg of messages) {
        // Not stored yet: an empty answer now would be cached as final
        if (unconfirmedMessageIds.has(msg.id)) continue
        // When processing just completed or refresh key changed, always
        // re-fetch for the latest message; otherwise skip anything already
        // resolved (cached resources or a known-empty result).
        const shouldRefetchLatest =
          (attachmentStatus === 'complete' || attachmentRefreshKey > 0) && msg === lastMessage
        if (shouldRefetchLatest || refreshAll) {
          idsToFetch.push(msg.id)
          continue
        }
        if (messageResources[msg.id] || adopted[msg.id] || checkedEmptyRef.current.has(msg.id)) {
          resolvedIds?.current.add(msg.id)
          continue
        }
        idsToFetch.push(msg.id)
      }

      if (idsToFetch.length === 0) return

      try {
        // Single bulk IPC for the whole window (R4.2); the command returns
        // only messages that actually have resources.
        const fetched = await invoke<Record<string, MessageResources>>(
          'get_message_resources_batch',
          { messageIds: idsToFetch }
        )
        for (const id of idsToFetch) {
          if (!fetched[id]) checkedEmptyRef.current.add(id)
        }
        pendingResolvedRef.current.push(...idsToFetch)
        setResolveTick((tick) => tick + 1)
        if (Object.keys(fetched).length > 0) {
          setMessageResources((prev) => ({ ...prev, ...fetched }))
          // Stored attachments replace the in-memory ones of a just-sent message
          const store = useMessageStore.getState()
          for (const msg of messages) {
            const stored = fetched[msg.id]
            if (stored && msg.conversation_id) {
              store.reconcileLocalAttachments(
                msg.conversation_id,
                msg.id,
                stored.attachments.length
              )
            }
          }
        }
      } catch (e) {
        logger.error('Failed to fetch message resources (batch)', e)
        // Nothing more will arrive: do not keep the transcript hidden
        pendingResolvedRef.current.push(...idsToFetch)
        setResolveTick((tick) => tick + 1)
      }
    }

    if (messages.length > 0) {
      void fetchResources()
    }
  }, [messages, attachmentStatus, attachmentRefreshKey])

  // Primed resources show from the reply's first render; the effect above
  // then moves them into state (same object, so rows see no change).
  return useMemo(() => {
    let merged: Record<string, MessageResources> | null = null
    for (const msg of messages) {
      if (messageResources[msg.id]) continue
      const primedValue = peekPrimedResources(msg.id)
      if (!primedValue) continue
      merged ??= { ...messageResources }
      merged[msg.id] = primedValue
    }
    return merged ?? messageResources
  }, [messages, messageResources])
}
