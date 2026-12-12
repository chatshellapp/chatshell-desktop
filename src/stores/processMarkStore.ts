import { create } from 'zustand'

/**
 * Whether a live turn's header spinner is inside the transcript viewport,
 * keyed by fold key (`liveRunFoldKey(conversationId)`). The jump-to-latest
 * button drops its progress ring while the spinner is in view, so one
 * progress indicator shows at a time. Session-only.
 */
interface ProcessMarkState {
  visible: Record<string, boolean>
  setVisible: (key: string, visible: boolean) => void
  clear: (key: string) => void
}

export const useProcessMarkStore = create<ProcessMarkState>((set) => ({
  visible: {},
  setVisible: (key, visible) =>
    set((state) =>
      state.visible[key] === visible ? state : { visible: { ...state.visible, [key]: visible } }
    ),
  clear: (key) =>
    set((state) => {
      if (!(key in state.visible)) return state
      const visible = { ...state.visible }
      delete visible[key]
      return { visible }
    }),
}))
