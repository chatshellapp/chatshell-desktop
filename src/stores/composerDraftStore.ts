import type { SetStateAction } from 'react'
import { create } from 'zustand'
import type { Attachment } from '@/components/chat-input/types'

/** A model or assistant the user picked for one conversation. */
export type DraftSelection = { kind: 'model'; id: string } | { kind: 'assistant'; id: string }

/**
 * What the composer holds for one conversation: the unsent text, the staged
 * attachments, and the model or assistant picked in it. Kept in memory only,
 * so switching conversations keeps each one's draft until the app quits.
 */
export interface ComposerDraft {
  text: string
  attachments: Attachment[]
  selection: DraftSelection | null
}

const EMPTY_ATTACHMENTS: Attachment[] = []

export const EMPTY_DRAFT: ComposerDraft = {
  text: '',
  attachments: EMPTY_ATTACHMENTS,
  selection: null,
}

interface ComposerDraftStore {
  drafts: Record<string, ComposerDraft>
  setText: (conversationId: string, next: SetStateAction<string>) => void
  setAttachments: (conversationId: string, next: SetStateAction<Attachment[]>) => void
  setSelection: (conversationId: string, selection: DraftSelection | null) => void
  /** Drops the whole draft, e.g. when its conversation is deleted. */
  removeDraft: (conversationId: string) => void
}

function resolve<T>(next: SetStateAction<T>, previous: T): T {
  return typeof next === 'function' ? (next as (value: T) => T)(previous) : next
}

function isEmpty(draft: ComposerDraft): boolean {
  return draft.text === '' && draft.attachments.length === 0 && draft.selection === null
}

export const useComposerDraftStore = create<ComposerDraftStore>()((set) => {
  /** Applies a change to one draft; a draft left empty is dropped. */
  const update = (conversationId: string, change: (draft: ComposerDraft) => ComposerDraft) =>
    set((state) => {
      const previous = state.drafts[conversationId] ?? EMPTY_DRAFT
      const next = change(previous)
      if (next === previous) return state
      const drafts = { ...state.drafts }
      if (isEmpty(next)) {
        delete drafts[conversationId]
      } else {
        drafts[conversationId] = next
      }
      return { drafts }
    })

  return {
    drafts: {},

    setText: (conversationId, next) =>
      update(conversationId, (draft) => {
        const text = resolve(next, draft.text)
        return text === draft.text ? draft : { ...draft, text }
      }),

    setAttachments: (conversationId, next) =>
      update(conversationId, (draft) => {
        const attachments = resolve(next, draft.attachments)
        return attachments === draft.attachments ? draft : { ...draft, attachments }
      }),

    setSelection: (conversationId, selection) =>
      update(conversationId, (draft) =>
        draft.selection?.kind === selection?.kind && draft.selection?.id === selection?.id
          ? draft
          : { ...draft, selection }
      ),

    removeDraft: (conversationId) =>
      set((state) => {
        if (!(conversationId in state.drafts)) return state
        const drafts = { ...state.drafts }
        delete drafts[conversationId]
        return { drafts }
      }),
  }
})

/** The draft of one conversation (an empty one when it has none). */
export function getComposerDraft(conversationId: string): ComposerDraft {
  return useComposerDraftStore.getState().drafts[conversationId] ?? EMPTY_DRAFT
}
