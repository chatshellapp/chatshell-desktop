import { create } from 'zustand'

// Process durations of a run (design §4.3). Session only: the database does
// not record when thinking started or how long a run took, so a reply from
// an earlier session shows no duration rather than a made-up one.

interface LiveTiming {
  /** Thinking is streaming since this time (epoch ms). */
  thinkingSince: number | null
  /** Thinking time accumulated from earlier thinking segments. */
  thinkingMs: number
}

export interface RunTiming {
  /** First response event to completion (the pre-token wait excluded),
   * including tool time. */
  wallMs: number
  /** Time spent streaming reasoning; 0 when none was observed. */
  thinkingMs: number
}

interface ProcessTimingState {
  live: Record<string, LiveTiming>
  /** Saved reply id -> timing of the run that produced it. */
  saved: Record<string, RunTiming>
  /** A reasoning chunk arrived: thinking is active. */
  markThinking: (conversationId: string, now?: number) => void
  /** Answer text or a tool call arrived: thinking paused. */
  pauseThinking: (conversationId: string, now?: number) => void
  /** The live run was saved as `messageId`; `startedAt` is when its first
   * response event arrived. */
  adoptLive: (
    conversationId: string,
    messageId: string,
    startedAt: number | null,
    now?: number
  ) => void
  /** The live run ended without a saved reply. */
  clearLive: (conversationId: string) => void
}

function closedThinkingMs(timing: LiveTiming | undefined, now: number): number {
  if (!timing) return 0
  return timing.thinkingMs + (timing.thinkingSince !== null ? now - timing.thinkingSince : 0)
}

export const useProcessTimingStore = create<ProcessTimingState>()((set) => ({
  live: {},
  saved: {},
  markThinking: (conversationId, now = Date.now()) =>
    set((state) => {
      const current = state.live[conversationId]
      if (current?.thinkingSince != null) return state
      return {
        live: {
          ...state.live,
          [conversationId]: { thinkingSince: now, thinkingMs: current?.thinkingMs ?? 0 },
        },
      }
    }),
  pauseThinking: (conversationId, now = Date.now()) =>
    set((state) => {
      const current = state.live[conversationId]
      if (!current || current.thinkingSince === null) return state
      return {
        live: {
          ...state.live,
          [conversationId]: { thinkingSince: null, thinkingMs: closedThinkingMs(current, now) },
        },
      }
    }),
  adoptLive: (conversationId, messageId, startedAt, now = Date.now()) =>
    set((state) => {
      const rest = { ...state.live }
      const current = rest[conversationId]
      delete rest[conversationId]
      if (startedAt === null) return { live: rest }
      return {
        live: rest,
        saved: {
          ...state.saved,
          [messageId]: {
            wallMs: Math.max(0, now - startedAt),
            thinkingMs: closedThinkingMs(current, now),
          },
        },
      }
    }),
  clearLive: (conversationId) =>
    set((state) => {
      if (!(conversationId in state.live)) return state
      const rest = { ...state.live }
      delete rest[conversationId]
      return { live: rest }
    }),
}))
