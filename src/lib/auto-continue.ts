import { invoke } from '@tauri-apps/api/core'
import { useMessageStore } from '@/stores/message'
import { useConversationStore } from '@/stores/conversation'
import { useModelStore } from '@/stores/modelStore'
import { resolveSelection } from '@/stores/conversation/selection'
import { continueReplyWith, type ReplyChoice } from '@/lib/continue-reply'
import { logger } from '@/lib/logger'
import type { Message } from '@/types'
import type { RunEnding } from '@/types/generated/RunEnding'

/**
 * Automatic continuation (as on iOS and Android): a reply that broke off
 * after output because the connection dropped or the network went away
 * continues by itself once the device is online, a limited number of
 * times per reply this session, each attempt waiting longer. The core
 * decides whether and when (`auto_continue_delay`); a stop, an output
 * limit, or any other failure waits for the person.
 */

/** How long after the network came or went a failure still counts as the network's. */
const NETWORK_CHANGE_WINDOW_MS = 15_000

let lastNetworkChange: number | null = null
let watchingNetwork = false

function watchNetwork() {
  if (watchingNetwork || typeof window === 'undefined') return
  watchingNetwork = true
  const mark = () => {
    lastNetworkChange = Date.now()
  }
  window.addEventListener('online', mark)
  window.addEventListener('offline', mark)
}

/** Whether the device is offline or its network changed in the last moments. */
export function networkLostRecently(now = Date.now()): boolean {
  if (!navigator.onLine) return true
  return lastNetworkChange !== null && now - lastNetworkChange < NETWORK_CHANGE_WINDOW_MS
}

/** Automatic continuations per reply this session. */
const attemptsByReply = new Map<string, number>()
/** The pending automatic continuation per conversation, by its cancel. */
const pendingByConversation = new Map<string, () => void>()

/** Drop the conversation's pending automatic continuation, if any. */
export function cancelAutoContinue(conversationId: string) {
  pendingByConversation.get(conversationId)?.()
  pendingByConversation.delete(conversationId)
}

/** Who continues the reply: the conversation's selection when it is open
 * (as the Continue button), else the model or assistant that wrote it. */
async function choiceFor(conversationId: string, reply: Message): Promise<ReplyChoice | null> {
  const conversations = useConversationStore.getState()
  if (conversations.currentConversation?.id === conversationId) {
    const { selectedAssistant, selectedModel } = conversations
    const model = selectedAssistant
      ? useModelStore.getState().getModelById(selectedAssistant.model_id)
      : selectedModel
    if (model) return { model, assistant: selectedAssistant ?? null }
  }
  if (!reply.sender_id || (reply.sender_type !== 'model' && reply.sender_type !== 'assistant')) {
    return null
  }
  const resolved = await resolveSelection({ kind: reply.sender_type, id: reply.sender_id })
  if (!resolved) return null
  if (resolved.kind === 'model') return { model: resolved.model, assistant: null }
  const model = useModelStore.getState().getModelById(resolved.assistant.model_id)
  return model ? { model, assistant: resolved.assistant } : null
}

/**
 * A run of `conversationId` ended as `ending`, leaving the saved reply
 * `replyId`: continue it by itself when the core says so. Any run that
 * starts in the conversation before then supersedes it.
 */
export async function considerAutoContinue(
  conversationId: string,
  replyId: string,
  ending: RunEnding
): Promise<void> {
  watchNetwork()
  cancelAutoContinue(conversationId)
  const attempt = attemptsByReply.get(replyId) ?? 0
  let delay: number | null
  try {
    delay = await invoke<number | null>('auto_continue_delay', {
      ending,
      networkLostRecently: networkLostRecently(),
      attempts: attempt,
    })
  } catch (error) {
    logger.error('[autoContinue] Failed to ask whether to continue:', error)
    return
  }
  if (delay === null || delay === undefined) return
  const wait = delay

  // Each run start restamps this: a different value means another run began.
  const runStamp = useMessageStore.getState().getConversationState(conversationId).waitingSince
  let timer: ReturnType<typeof setTimeout> | undefined
  let onOnline: (() => void) | undefined
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer)
    if (onOnline) window.removeEventListener('online', onOnline)
  }
  pendingByConversation.set(conversationId, cancel)

  const fire = async () => {
    if (pendingByConversation.get(conversationId) !== cancel) return
    pendingByConversation.delete(conversationId)
    const state = useMessageStore.getState().getConversationState(conversationId)
    const reply = state.messages[state.messages.length - 1]
    if (
      state.isStreaming ||
      state.waitingSince !== runStamp ||
      reply?.id !== replyId ||
      state.runOutcomes[replyId]?.kind !== 'failed'
    ) {
      return
    }
    const choice = await choiceFor(conversationId, reply)
    if (!choice) return
    attemptsByReply.set(replyId, attempt + 1)
    logger.info('[autoContinue] Continuing the interrupted reply', {
      conversationId,
      replyId,
      attempt: attempt + 1,
    })
    try {
      await continueReplyWith(conversationId, replyId, choice)
    } catch (error) {
      logger.error('[autoContinue] Failed to continue the reply:', error)
    }
  }
  const schedule = () => {
    timer = setTimeout(() => void fire(), wait)
  }
  if (navigator.onLine) {
    schedule()
  } else {
    // A network that is back may still be settling: the wait starts then.
    onOnline = () => {
      if (onOnline) window.removeEventListener('online', onOnline)
      onOnline = undefined
      schedule()
    }
    window.addEventListener('online', onOnline)
  }
}
