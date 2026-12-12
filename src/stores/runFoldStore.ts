import { create } from 'zustand'

/** Fold key of the live (streaming) run of a conversation. */
export const liveRunFoldKey = (conversationId: string) => `live:${conversationId}`

/** Fold key of one merged step line inside a run (its id is the first tool
 * call id, the same in the live run and the saved reply). */
export const clusterFoldKey = (runKey: string, clusterId: string) => `${runKey}::${clusterId}`

interface RunFoldState {
  // Manual expand/collapse per run (message id, or the live key). Session
  // only: reopening the app restores the defaults.
  overrides: Record<string, boolean>
  // Replies that just finished streaming: they mount open, as the live run
  // was, and fold with an animation. Consumed on first mount.
  justSaved: Record<string, true>
  consumeJustSaved: (messageId: string) => void
  setExpanded: (key: string, expanded: boolean) => void
  // The live run was saved as `messageId`: its toggle carries over.
  adoptLiveOverride: (conversationId: string, messageId: string) => void
  // The live run ended without a saved reply.
  clearLiveOverride: (conversationId: string) => void
}

export const useRunFoldStore = create<RunFoldState>()((set) => ({
  overrides: {},
  justSaved: {},
  consumeJustSaved: (messageId) =>
    set((state) => {
      if (!state.justSaved[messageId]) return state
      const justSaved = { ...state.justSaved }
      delete justSaved[messageId]
      return { justSaved }
    }),
  setExpanded: (key, expanded) =>
    set((state) => ({ overrides: { ...state.overrides, [key]: expanded } })),
  adoptLiveOverride: (conversationId, messageId) =>
    set((state) => {
      // The run's own toggle and its lines' toggles move to the saved reply.
      const liveKey = liveRunFoldKey(conversationId)
      const prefix = `${liveKey}::`
      const moved = Object.keys(state.overrides).filter(
        (k) => k === liveKey || k.startsWith(prefix)
      )
      const justSaved = { ...state.justSaved, [messageId]: true as const }
      if (moved.length === 0) return { justSaved }
      const overrides = { ...state.overrides }
      for (const key of moved) {
        overrides[messageId + key.slice(liveKey.length)] = overrides[key]
        delete overrides[key]
      }
      return { overrides, justSaved }
    }),
  clearLiveOverride: (conversationId) =>
    set((state) => {
      const liveKey = liveRunFoldKey(conversationId)
      const prefix = `${liveKey}::`
      const dropped = Object.keys(state.overrides).filter(
        (k) => k === liveKey || k.startsWith(prefix)
      )
      if (dropped.length === 0) return state
      const overrides = { ...state.overrides }
      for (const key of dropped) delete overrides[key]
      return { overrides }
    }),
}))
