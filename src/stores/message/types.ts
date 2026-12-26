import type { Message, Conversation, UserAttachment } from '@/types'
import type { PreparingStep } from '@/hooks/chat-events/types'
import type { Draft } from 'immer'
import type { RunEnding } from '@/types/generated/RunEnding'

// Streaming tool call (before saved to DB)
export interface StreamingToolCall {
  id: string
  tool_name: string
  tool_input: string
  tool_output?: string
  // pending: announced by the model, queued; running: executing now (the
  // backend's tool-call-running event); success once it finished.
  status: 'pending' | 'running' | 'success' | 'error' | 'cancelled'
  error?: string
  // Measured run time (tool-call-finished), before the batch's results land
  duration_ms?: number
  // Order in which this tool call was received (for proper display ordering)
  order: number
  // Content that was accumulated before this tool call started
  // This allows proper interleaving during streaming display
  contentBefore?: string
  // Reasoning content that was accumulated before this tool call started
  // This allows proper interleaving of thinking blocks with tool calls
  reasoningBefore?: string
}

// A turn whose generation ended without a saved reply. Session-only: it is
// never persisted, so a blank assistant row can never sync.
export interface FailedTurn {
  // 'failed': provider/network error; 'stopped': the user stopped the
  // generation before any output.
  kind: 'failed' | 'stopped'
  error: string | null
  // The reply a failed regenerate replaced. The backend leaf is moved back
  // to it, and the failed turn offers to show it again.
  previousReplyId: string | null
}

// How a saved reply's run ended when it did not complete normally
// (partial output kept). Session-only.
export interface RunOutcome {
  /** `limited`: the last model call stopped at its output token limit. */
  kind: 'failed' | 'stopped' | 'limited'
  error?: string
  /** Why a failed run broke off, when that is known: the app was closed or
   * killed mid-reply (`interrupted`), or the connection dropped
   * (`connection`). Shown in plain words instead of the error text. */
  reason?: 'interrupted' | 'connection'
}

/** The footer outcome of a run ending ranked by the core
 * (`conversation::run_ending`). `error` is the stream's error text, shown
 * when no plain-words reason replaces it. */
export function runOutcomeOfEnding(ending: RunEnding, error?: string | null): RunOutcome {
  const withError = (outcome: RunOutcome): RunOutcome => (error ? { ...outcome, error } : outcome)
  switch (ending.kind) {
    case 'stopped':
      return { kind: 'stopped' }
    case 'output_limit_reached':
      return withError({ kind: 'limited' })
    case 'interrupted':
      return withError({ kind: 'failed', reason: 'interrupted' })
    case 'connection_lost':
      return withError({ kind: 'failed', reason: 'connection' })
    default:
      return withError({ kind: 'failed' })
  }
}

// The endings a saved reply carries (`messages.outcome`; core
// `RunEnding::saved`).
const SAVED_OUTCOMES: Record<string, RunOutcome> = {
  interrupted: Object.freeze(runOutcomeOfEnding({ kind: 'interrupted' })),
  output_limited: Object.freeze(runOutcomeOfEnding({ kind: 'output_limit_reached' })),
  stopped: Object.freeze(runOutcomeOfEnding({ kind: 'stopped' })),
}

/** How a saved reply's turn ended (`Message.outcome`) as a footer outcome.
 * Returns shared objects, so memoized rows keep their identity. */
export function runOutcomeOfMessage(outcome: string | undefined): RunOutcome | undefined {
  return outcome && Object.hasOwn(SAVED_OUTCOMES, outcome) ? SAVED_OUTCOMES[outcome] : undefined
}

// Per-conversation state
/** A preparation step shown in the turn header, with when it began. */
export type TurnPreparing = PreparingStep & { since: number }

export interface ConversationState {
  // Tail window of loaded messages (see MESSAGES_PAGE_SIZE); grows upward
  // via loadOlderMessages and resets on loadMessages.
  messages: Message[]
  // Sibling variant groups (resend/regenerate alternates): parent id (or ''
  // for first-turn messages with no parent) -> ordered sibling message ids.
  siblingGroups: Record<string, string[]>
  // Whether older messages exist beyond the loaded window.
  hasOlderMessages: boolean
  // Whether an upward page load is in flight.
  isLoadingOlder: boolean
  isLoading: boolean
  // send_message is in flight for this conversation (send control disabled)
  isSending: boolean
  isStreaming: boolean
  streamingContent: string
  // Streaming reasoning/thinking content from models with GPT-5, Gemini thinking
  streamingReasoningContent: string
  // Whether reasoning has actually started (received first reasoning chunk)
  isReasoningActive: boolean
  isWaitingForAI: boolean
  // When the current wait began (epoch ms); the elapsed timer reads it so it
  // survives the waiting row remounting, e.g. on a conversation switch
  waitingSince: number | null
  // When the first response event (text, reasoning, tool call, image) ended
  // that wait (epoch ms); the turn's running time counts from here
  respondingSince: number | null
  // The preparation step holding up the request before the first response
  // event, and when that kind of step began (epoch ms); the header names
  // it once it has run for a moment
  preparing: TurnPreparing | null
  attachmentStatus: 'idle' | 'processing' | 'complete' | 'error'
  // Counter that increments to force attachment refresh
  attachmentRefreshKey: number
  // Track URL fetch statuses for each message: { messageId: { url: status } }
  urlStatuses: Record<string, Record<string, 'fetching' | 'fetched'>>
  // Generation that ended without a saved reply (see FailedTurn)
  failedTurn: FailedTurn | null
  // Saved replies whose run failed or was stopped: messageId -> outcome
  runOutcomes: Record<string, RunOutcome>
  // stopGeneration was requested for the current run
  stopRequested: boolean
  // The reply the current regenerate replaces (restored if it fails empty)
  regenerateTargetId: string | null
  // The cut-off reply the current continuation streams into: it shows the
  // live run in place of the separate streaming row
  continueTargetId: string | null
  // Track streaming tool calls (MCP): { toolCallId: StreamingToolCall }
  streamingToolCalls: Record<string, StreamingToolCall>
  // Track streaming generated images (base64 data URLs)
  streamingImages: string[]
  // Messages queued while AI is still streaming
  pendingMessages: PendingMessage[]
  // Attachments of just-sent user messages as sent: messageId -> list.
  // Shown until the stored attachment rows have been fetched.
  localAttachments: Record<string, LocalAttachment[]>
}

// A user message attachment held in memory until its stored row arrives
export interface LocalAttachment {
  id: string
  name: string
  mimeType: string
  // Size in bytes
  size: number
  // Image as a data URL
  dataUrl?: string
  // File text, or base64 bytes of a binary document
  content?: string
  base64?: string
  // A stored attachment reused by a resend: shown from storage as is
  stored?: UserAttachment
}

// Default state for a new conversation
export const createDefaultConversationState = (): ConversationState => ({
  messages: [],
  siblingGroups: {},
  hasOlderMessages: false,
  isLoadingOlder: false,
  isLoading: false,
  isSending: false,
  isStreaming: false,
  streamingContent: '',
  streamingReasoningContent: '',
  isReasoningActive: false,
  isWaitingForAI: false,
  waitingSince: null,
  respondingSince: null,
  preparing: null,
  attachmentStatus: 'idle',
  attachmentRefreshKey: 0,
  urlStatuses: {},
  failedTurn: null,
  runOutcomes: {},
  stopRequested: false,
  regenerateTargetId: null,
  continueTargetId: null,
  streamingToolCalls: {},
  streamingImages: [],
  pendingMessages: [],
  localAttachments: {},
})

// Message store state (without actions)
export interface MessageStoreState {
  // Record of conversationId -> state
  conversationStates: Record<string, ConversationState>

  // Global states
  error: string | null

  // Callback for inter-store communication (avoids direct store imports)
  onNewConversationCreated?: (conversation: Conversation) => void | Promise<void>
}

// Selector actions
export interface MessageStoreSelectors {
  // Get state for specific conversation (creates if doesn't exist)
  getConversationState: (conversationId: string) => ConversationState
}

// Streaming-related actions
export interface MessageStoreStreamingActions {
  setStreamingContent: (conversationId: string, content: string) => void
  setIsStreaming: (conversationId: string, isStreaming: boolean) => void
  appendStreamingChunk: (conversationId: string, chunk: string) => void
  appendStreamingReasoningChunk: (conversationId: string, chunk: string) => void
  setIsWaitingForAI: (conversationId: string, isWaiting: boolean) => void
  setIsReasoningActive: (conversationId: string, isActive: boolean) => void
  // Image streaming actions
  appendStreamingImage: (conversationId: string, imageUrl: string) => void
  // Tool call streaming actions (MCP)
  addStreamingToolCall: (
    conversationId: string,
    toolCallId: string,
    toolName: string,
    toolInput: string
  ) => void
  updateStreamingToolCall: (conversationId: string, toolCallId: string, toolOutput: string) => void
  // Per-tool progress inside a batch: rig only releases results once the
  // whole batch ran, so running/finished arrive separately from the output.
  setStreamingToolCallRunning: (conversationId: string, toolCallId: string) => void
  /** The backend reports a preparation step (null: done). */
  setTurnPreparing: (conversationId: string, step: PreparingStep | null) => void
  setStreamingToolCallFinished: (
    conversationId: string,
    toolCallId: string,
    durationMs: number | null
  ) => void
  clearStreamingToolCalls: (conversationId: string) => void
}

// A message queued for sending while the AI is still streaming
export interface PendingMessage {
  content: string
  conversationId: string
  provider: string
  model: string
  apiKey?: string
  baseUrl?: string
  apiStyle?: string
  includeHistory?: boolean
  systemPrompt?: string
  userPrompt?: string
  modelDbId?: string
  assistantDbId?: string
  urlsToFetch?: string[]
  images?: { name: string; base64: string; mimeType: string }[]
  files?: { name: string; content: string; base64?: string; mimeType: string }[]
  parameterOverrides?: SendMessageParameterOverrides
  contextMessageCount?: number | null
  useProviderDefaults?: boolean
  reuseFetchResultIds?: string[]
  // Set when sending this message failed. It stays at the head of the queue
  // and pauses it until the user retries or removes it.
  error?: string
}

// Parameter overrides for conversation-level settings
export interface SendMessageParameterOverrides {
  temperature?: number
  max_tokens?: number
  top_p?: number
  frequency_penalty?: number
  presence_penalty?: number
}

// CRUD actions (message create, read, update, delete, lifecycle)
export interface MessageStoreCrudActions {
  loadMessages: (conversationId: string) => Promise<void>
  loadOlderMessages: (conversationId: string) => Promise<boolean>
  loadAllMessages: (conversationId: string) => Promise<void>
  ensureMessageLoaded: (conversationId: string, messageId: string) => Promise<void>
  sendMessage: (
    content: string,
    conversationId: string | null,
    provider: string,
    model: string,
    apiKey?: string,
    baseUrl?: string,
    apiStyle?: string,
    includeHistory?: boolean,
    systemPrompt?: string,
    userPrompt?: string,
    modelDbId?: string,
    assistantDbId?: string,
    urlsToFetch?: string[],
    images?: { name: string; base64: string; mimeType: string }[],
    files?: { name: string; content: string; base64?: string; mimeType: string }[],
    parameterOverrides?: SendMessageParameterOverrides,
    contextMessageCount?: number | null,
    useProviderDefaults?: boolean,
    reuseFetchResultIds?: string[],
    siblingOfMessageId?: string,
    reuseAttachmentIds?: string[],
    // Stored rows of the reused attachments, shown before they are re-linked
    reusedAttachments?: UserAttachment[]
  ) => Promise<void>
  // Non-destructive resend: same as sendMessage but the new user message
  // becomes a sibling variant of `siblingOfMessageId`.
  resendMessage: (
    content: string,
    conversationId: string,
    siblingOfMessageId: string,
    provider: string,
    model: string,
    apiKey?: string,
    baseUrl?: string,
    apiStyle?: string,
    includeHistory?: boolean,
    systemPrompt?: string,
    userPrompt?: string,
    modelDbId?: string,
    assistantDbId?: string,
    urlsToFetch?: string[],
    images?: { name: string; base64: string; mimeType: string }[],
    files?: { name: string; content: string; base64?: string; mimeType: string }[],
    parameterOverrides?: SendMessageParameterOverrides,
    contextMessageCount?: number | null,
    useProviderDefaults?: boolean,
    reuseFetchResultIds?: string[],
    reuseAttachmentIds?: string[],
    reusedAttachments?: UserAttachment[]
  ) => Promise<void>
  // Regenerate an assistant reply as a sibling variant of the same user
  // message (backend rewinds the active leaf and re-runs generation).
  regenerateMessage: (
    conversationId: string,
    messageId: string,
    provider: string,
    model: string,
    apiKey?: string,
    baseUrl?: string,
    apiStyle?: string,
    systemPrompt?: string,
    userPrompt?: string,
    modelDbId?: string,
    assistantDbId?: string,
    parameterOverrides?: SendMessageParameterOverrides,
    contextMessageCount?: number | null,
    useProviderDefaults?: boolean,
    disableTools?: boolean
  ) => Promise<void>
  // Continue a cut-off reply in place: the new output is appended to it.
  continueMessage: (
    conversationId: string,
    messageId: string,
    provider: string,
    model: string,
    apiKey?: string,
    baseUrl?: string,
    apiStyle?: string,
    modelDbId?: string,
    assistantDbId?: string,
    contextMessageCount?: number | null
  ) => Promise<void>
  // Switch the active branch to the one containing the message.
  setActiveBranch: (conversationId: string, messageId: string) => Promise<void>
  // Re-fetch sibling variant groups without reloading the message window.
  refreshSiblingGroups: (conversationId: string) => Promise<void>
  stopGeneration: (conversationId: string) => Promise<void>
  clearMessages: (conversationId: string) => Promise<void>
  deleteMessagesFrom: (conversationId: string, messageId: string) => Promise<void>
  addMessage: (conversationId: string, message: Message) => void
  setAttachmentStatus: (
    conversationId: string,
    status: 'idle' | 'processing' | 'complete' | 'error'
  ) => void
  incrementAttachmentRefreshKey: (conversationId: string) => void
  // Record a generation that ended without a saved reply. A failure (not a
  // stop) pauses the send queue until the turn is retried or dismissed.
  failTurn: (conversationId: string, kind: FailedTurn['kind'], error: string | null) => void
  // Add a reply finished with a non-normal outcome
  setRunOutcome: (conversationId: string, messageId: string, outcome: RunOutcome) => void
  clearRunOutcome: (conversationId: string, messageId: string) => void
  // Remove the failed turn and resume the send queue
  dismissFailedTurn: (conversationId: string) => void
  // Reload the window onto the restored previous reply and dismiss
  showPreviousReply: (conversationId: string) => Promise<void>
  cleanupConversation: (conversationId: string) => void
  removeConversationState: (conversationId: string) => void
  enqueueMessage: (conversationId: string, message: PendingMessage) => void
  removePendingMessage: (conversationId: string, index: number) => void
  processNextPendingMessage: (conversationId: string) => void
  // Drop a message's local attachments once at least as many stored ones
  // have been fetched for it
  reconcileLocalAttachments: (
    conversationId: string,
    messageId: string,
    storedCount: number
  ) => void
  // Clear the error of a failed queued message and send it when idle
  retryPendingMessage: (conversationId: string) => void
  // Move a queued message to the head of the queue and send it right away,
  // stopping the running turn first if there is one
  sendPendingMessageNow: (conversationId: string, index: number) => Promise<void>
  clearPendingMessages: (conversationId: string) => void
}

// URL status actions
export interface MessageStoreUrlActions {
  setUrlStatuses: (conversationId: string, messageId: string, urls: string[]) => void
  markUrlFetched: (conversationId: string, messageId: string, url: string) => void
  clearUrlStatuses: (conversationId: string, messageId: string) => void
}

// Combined actions type (for backwards compatibility)
export interface MessageStoreActions extends MessageStoreCrudActions, MessageStoreUrlActions {}

// Combined message store type
export interface MessageStore
  extends MessageStoreState,
    MessageStoreSelectors,
    MessageStoreStreamingActions,
    MessageStoreActions {}

// Chat window page size: the initial tail window and each upward page loaded
// by loadOlderMessages. The backend query enforces it (limit + cursor); the
// store holds only what the initial window plus user-driven upward pages
// have loaded, and loadMessages resets back to the tail window.
export const MESSAGES_PAGE_SIZE = 100

// Helper types for action creators
export type ImmerSet = (
  nextStateOrUpdater: MessageStore | Partial<MessageStore> | ((state: Draft<MessageStore>) => void)
) => void
export type StoreGet = () => MessageStore
