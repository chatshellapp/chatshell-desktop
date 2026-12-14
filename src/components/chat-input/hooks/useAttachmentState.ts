import { useCallback } from 'react'
import { type Attachment, type AttachmentType } from '../types'
import { EMPTY_DRAFT, useComposerDraftStore } from '@/stores/composerDraftStore'

// Monotonic suffix for attachment ids: two attachments of one type added
// in the same millisecond must keep distinct ids, or removeAttachment
// drops both at once.
let attachmentSeq = 0

export interface UseAttachmentStateReturn {
  attachments: Attachment[]
  setAttachments: React.Dispatch<React.SetStateAction<Attachment[]>>
  addAttachment: (type: AttachmentType, name: string) => void
  removeAttachment: (id: string) => void
  clearAttachments: () => void
}

/**
 * The staged attachments of one conversation's draft. The setters stay bound
 * to that conversation, so a file that finishes loading after the user
 * switched away still lands in the draft it was added to.
 */
export function useAttachmentState(conversationId: string): UseAttachmentStateReturn {
  const attachments = useComposerDraftStore(
    (state) => (state.drafts[conversationId] ?? EMPTY_DRAFT).attachments
  )
  const setDraftAttachments = useComposerDraftStore((state) => state.setAttachments)
  const setAttachments: React.Dispatch<React.SetStateAction<Attachment[]>> = useCallback(
    (next) => setDraftAttachments(conversationId, next),
    [conversationId, setDraftAttachments]
  )

  const addAttachment = useCallback(
    (type: AttachmentType, name: string) => {
      const newAttachment: Attachment = {
        id: `${type}-${Date.now()}-${attachmentSeq++}`,
        type,
        name,
      }
      setAttachments((prev) => [...prev, newAttachment])
    },
    [setAttachments]
  )

  const removeAttachment = useCallback(
    (id: string) => {
      setAttachments((prev) => prev.filter((att) => att.id !== id))
    },
    [setAttachments]
  )

  const clearAttachments = useCallback(() => {
    setAttachments([])
  }, [setAttachments])

  return {
    attachments,
    setAttachments,
    addAttachment,
    removeAttachment,
    clearAttachments,
  }
}
