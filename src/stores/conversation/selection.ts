import { invoke } from '@tauri-apps/api/core'
import type { Assistant, Model, ReplySender } from '@/types'
import type { DraftSelection } from '../composerDraftStore'
import type { ImmerSet, StoreGet } from './types'
import { logger } from '@/lib/logger'

/** How many recent reply senders to try before falling back. */
const RECENT_SENDER_LIMIT = 10

/**
 * The model or assistant of the last message sent in this session. Its reply
 * reaches the database only once it finishes, so a new conversation opened
 * meanwhile still follows the send.
 */
let lastSent: { selection: DraftSelection; at: number } | null = null

/** Records what the message just sent goes to. */
export function noteSentSelection(selection: DraftSelection) {
  lastSent = { selection, at: Date.now() }
}

/** Test hook: forget the session's last send. */
export function resetSentSelection() {
  lastSent = null
}

type Resolved = { kind: 'model'; model: Model } | { kind: 'assistant'; assistant: Assistant }

/** Shows a model as selected without recording it as the user's pick. */
export function applyModel(set: ImmerSet, model: Model | null) {
  set((draft) => {
    draft.selectedModel = model
    draft.selectedAssistant = null
  })
}

/** Shows an assistant as selected without recording it as the user's pick. */
export function applyAssistant(set: ImmerSet, assistant: Assistant | null) {
  set((draft) => {
    draft.selectedAssistant = assistant
    draft.selectedModel = null
  })
}

function applyResolved(set: ImmerSet, resolved: Resolved) {
  if (resolved.kind === 'model') {
    applyModel(set, resolved.model)
  } else {
    applyAssistant(set, resolved.assistant)
  }
}

/**
 * A model or assistant that can still be used: it exists, is not deleted,
 * and its provider is enabled. Null otherwise.
 */
export async function resolveSelection(selection: DraftSelection): Promise<Resolved | null> {
  const { useModelStore } = await import('../modelStore')
  const models = useModelStore.getState()
  const usableModel = (modelId: string): Model | null => {
    const model = models.getModelById(modelId)
    if (!model || model.is_deleted) return null
    const provider = models.getProviderById(model.provider_id)
    return provider?.is_enabled ? model : null
  }

  if (selection.kind === 'model') {
    const model = usableModel(selection.id)
    return model ? { kind: 'model', model } : null
  }

  const { useAssistantStore } = await import('../assistantStore')
  const assistant = useAssistantStore.getState().assistants.find((a) => a.id === selection.id)
  if (!assistant || !usableModel(assistant.model_id)) return null
  return { kind: 'assistant', assistant }
}

/**
 * Applies the model or assistant the user picked in this conversation's
 * draft, if it is still usable. Returns whether one was applied.
 */
export async function applyDraftSelection(
  set: ImmerSet,
  get: StoreGet,
  conversationId: string
): Promise<boolean> {
  const { getComposerDraft } = await import('../composerDraftStore')
  const picked = getComposerDraft(conversationId).selection
  if (!picked) return false
  const resolved = await resolveSelection(picked)
  if (!resolved || get().currentConversation?.id !== conversationId) return false
  applyResolved(set, resolved)
  logger.info('[conversationStore] Restored the draft selection:', picked)
  return true
}

/**
 * The selection of a conversation that has no model of its own yet (a new
 * conversation): the user's pick in its draft, else whatever wrote the most
 * recent AI reply in any conversation (or was just sent to, while its reply
 * is still being written), else nothing (the app then falls back
 * to its default model). Viewing a conversation never changes this; only
 * replies do.
 */
export async function applyNewConversationSelection(
  set: ImmerSet,
  get: StoreGet,
  conversationId: string
) {
  if (await applyDraftSelection(set, get, conversationId)) return

  let senders: ReplySender[] = []
  try {
    senders = await invoke<ReplySender[]>('list_recent_reply_senders', {
      limit: RECENT_SENDER_LIMIT,
    })
  } catch (error) {
    logger.error('[conversationStore] Failed to load recent reply senders:', error)
  }

  const candidates: DraftSelection[] = []
  for (const sender of senders) {
    if (sender.sender_type === 'model' || sender.sender_type === 'assistant') {
      candidates.push({ kind: sender.sender_type, id: sender.sender_id })
    }
  }
  const newestReplyAt = senders.length > 0 ? Date.parse(senders[0].last_reply_at) : -Infinity
  if (lastSent && !(lastSent.at <= newestReplyAt)) {
    candidates.unshift(lastSent.selection)
  }

  for (const candidate of candidates) {
    const resolved = await resolveSelection(candidate)
    if (!resolved) continue
    if (get().currentConversation?.id !== conversationId) return
    applyResolved(set, resolved)
    logger.info('[conversationStore] New conversation uses the most recent sender:', candidate)
    return
  }

  if (get().currentConversation?.id !== conversationId) return
  set((draft) => {
    draft.selectedModel = null
    draft.selectedAssistant = null
  })
  logger.info('[conversationStore] No recent reply sender is usable, cleared selection')
}
