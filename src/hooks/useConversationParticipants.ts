import { useState, useEffect, useCallback } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { ParticipantSummary } from '@/types'
import { useConversationStore } from '@/stores/conversation'
import { useUserStore } from '@/stores/userStore'
import { logger } from '@/lib/logger'

function sameParticipants(a: ParticipantSummary[] | undefined, b: ParticipantSummary[]): boolean {
  if (!a || a.length !== b.length) return false
  return a.every((participant, index) => {
    const other = b[index] as unknown as Record<string, unknown>
    const entries = Object.entries(participant)
    return (
      entries.length === Object.keys(other).length &&
      entries.every(([key, value]) => other[key] === value)
    )
  })
}

/**
 * The fetched map, keeping the previous array of every conversation whose
 * participants did not change (and the previous map when none did). It is
 * re-fetched after every reply; fresh arrays made every sidebar row
 * re-render each time.
 */
export function mergeParticipants(
  prev: Map<string, ParticipantSummary[]>,
  fetched: Map<string, ParticipantSummary[]>
): Map<string, ParticipantSummary[]> {
  let changed = prev.size !== fetched.size
  const next = new Map<string, ParticipantSummary[]>()
  for (const [id, participants] of fetched) {
    const old = prev.get(id)
    if (old && sameParticipants(old, participants)) {
      next.set(id, old)
    } else {
      next.set(id, participants)
      changed = true
    }
  }
  return changed ? next : prev
}

export function useConversationParticipants() {
  const conversations = useConversationStore((state) => state.conversations)
  const selfUser = useUserStore((state) => state.selfUser)
  const loadConversations = useConversationStore((state) => state.loadConversations)

  const [conversationParticipantsMap, setConversationParticipantsMap] = useState<
    Map<string, ParticipantSummary[]>
  >(new Map())

  // Load participants for all conversations
  useEffect(() => {
    const loadAllParticipants = async () => {
      if (conversations.length === 0 || !selfUser) {
        return
      }

      // One query for every conversation: a call per conversation (531 of
      // them) saturated the database pool and held up a message insert
      let fetched: Record<string, ParticipantSummary[]>
      try {
        fetched = await invoke<Record<string, ParticipantSummary[]>>(
          'get_conversation_participant_summaries',
          {
            conversationIds: conversations.map((conversation) => conversation.id),
            currentUserId: selfUser.id,
          }
        )
      } catch (error) {
        logger.error('Failed to load conversation participants:', error)
        return
      }
      const participantsMap = new Map<string, ParticipantSummary[]>(
        conversations.map((conversation) => [conversation.id, fetched[conversation.id] ?? []])
      )

      setConversationParticipantsMap((prev) => mergeParticipants(prev, participantsMap))
    }

    loadAllParticipants()
  }, [conversations, selfUser])

  // Refresh participants for a specific conversation
  const refreshConversationParticipants = useCallback(
    async (conversationId: string) => {
      if (!selfUser) return

      try {
        const participants = await invoke<ParticipantSummary[]>(
          'get_conversation_participant_summary',
          {
            conversationId: conversationId,
            currentUserId: selfUser.id,
          }
        )

        setConversationParticipantsMap((prev) => {
          if (sameParticipants(prev.get(conversationId), participants)) return prev
          const newMap = new Map(prev)
          newMap.set(conversationId, participants)
          return newMap
        })
      } catch (error) {
        logger.error('Failed to refresh participants:', error)
      }
    },
    [selfUser]
  )

  // Listen for chat-complete event
  useEffect(() => {
    const unlistenComplete = listen(
      'chat-complete',
      (event: { payload: { conversation_id?: string } }) => {
        if (event.payload.conversation_id) {
          setTimeout(() => {
            refreshConversationParticipants(event.payload.conversation_id!)
            loadConversations()
          }, 100)
        }
      }
    )

    return () => {
      unlistenComplete.then((fn) => fn())
    }
  }, [refreshConversationParticipants, loadConversations])

  return { conversationParticipantsMap, refreshConversationParticipants }
}
