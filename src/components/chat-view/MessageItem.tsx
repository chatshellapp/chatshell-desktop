import { memo, useCallback, useMemo } from 'react'
import { SiblingNavigator } from '@/components/chat-view/SiblingNavigator'
import { invoke } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { writeTextFile } from '@tauri-apps/plugin-fs'
import { logger } from '@/lib/logger'
import { ChatMessage } from '@/components/chat-message'
import {
  AttachmentPreview,
  ThinkingPreview,
  type ImageAttachmentData,
} from '@/components/attachment-preview'
import { ToolCallPreview } from '@/components/attachment-preview/tool-call-preview'
import { ProducedFilesRow } from './ProducedFilesRow'
import { deriveProducedFiles } from '@/lib/produced-files'
import { CitationSourcesContext, MarkdownContent } from '@/components/markdown-content'
import { citationSources } from '@/lib/citations'
import type { Message, ContextEnrichment, ProcessStep, UrlStatus } from '@/types'
import { isContentBlock, isThinkingStep, isToolCall, getDisplayOrder } from '@/types/process-step'
import type { MessageResources } from '@/types/message-resources'
import { groupOrderedSteps, splitRunItems, type GroupedItem } from '@/lib/step-grouping'
import { ProcessGroup, type ProcessStepItem } from './ProcessGroup'
import { useProcessTimingStore } from '@/stores/processTimingStore'
import { savedWallMs } from '@/lib/process-group'
import { CHAT_CONFIG, formatTimestamp } from './utils'
import type { DisplayInfo } from './hooks'
import { GeneratedImageGallery } from './GeneratedImageGallery'
import { RunOutcomeFooter } from './FailedTurn'
import type { LocalAttachment, RunOutcome } from '@/stores/message/types'
import { useMessageStore } from '@/stores/message'
import { liveRunFoldKey } from '@/stores/runFoldStore'
import type { LiveRun } from './hooks/useLiveRun'
import { GenerationSpeedLabel } from './GenerationSpeedLabel'
import type { UserAttachment } from '@/types'

const EMPTY_LOCAL_ATTACHMENTS: LocalAttachment[] = []

// A not-yet-stored attachment in the shape of a stored one
function localAsUserAttachment(local: LocalAttachment, createdAt: string): UserAttachment {
  if (local.stored) return local.stored
  return {
    type: 'file',
    id: local.id,
    file_name: local.name,
    file_size: local.size,
    mime_type: local.mimeType,
    storage_path: '',
    content_hash: '',
    created_at: createdAt,
  }
}

/**
 * Rough height placeholder for a row that has never rendered (CJK/latin
 * mixed ≈ 24px per 40 chars, plus row chrome). Only read before first paint;
 * the `auto` keyword then keeps the last-rendered real height.
 */
function rowExtentEstimate(content: string): number {
  return Math.round(Math.min(6000, 96 + (Math.min(content.length, 8000) / 40) * 24))
}

interface MessageItemProps {
  message: Message
  /** Previous message in the window; assistant items read the prior user
   * message's resources from it. Null at the window head. */
  prevUserMessage: Message | null
  /** Outcome of a reply that did not complete: the session's (with the
   * error) or else the saved `message.outcome`. */
  runOutcome?: RunOutcome
  /** Continue this reply where it stopped (the last reply, nothing
   * running); absent otherwise. */
  onContinue?: (messageId: string) => void
  /** A continuation streaming into this reply: its live steps and text
   * join the reply's own, as the merged reply will hold them. */
  live?: LiveRun
  messageResources: Record<string, MessageResources>
  urlStatuses: Record<string, Record<string, UrlStatus>>
  getMessageDisplayInfo: (message: Message) => DisplayInfo
  onCopy: () => void
  onRevert: (messageId: string) => void
  onDeleteFromHere: (messageId: string) => void
  onRegenerate: (messageId: string) => void
  onFork: (messageId: string) => void
  onExportAll: () => void
  onExportConversation: (messageId: string) => void
  onExportMessage: (messageId: string) => void
}

/**
 * Re-render only when the data this row actually reads changes: its own
 * message identity, the previous user message it pulls resources from, the
 * per-message slices of the shared resource/status maps (the map objects
 * themselves get new identities whenever ANY message updates), or one of the
 * stable callbacks (R1.1/R1.2).
 */
function messageItemPropsEqual(prev: MessageItemProps, next: MessageItemProps): boolean {
  if (prev.message !== next.message) return false
  if (prev.prevUserMessage !== next.prevUserMessage) return false
  if (prev.runOutcome !== next.runOutcome) return false
  if (prev.onContinue !== next.onContinue) return false
  if (prev.live !== next.live) return false
  if (prev.getMessageDisplayInfo !== next.getMessageDisplayInfo) return false
  if (
    prev.onCopy !== next.onCopy ||
    prev.onRevert !== next.onRevert ||
    prev.onDeleteFromHere !== next.onDeleteFromHere ||
    prev.onRegenerate !== next.onRegenerate ||
    prev.onFork !== next.onFork ||
    prev.onExportAll !== next.onExportAll ||
    prev.onExportConversation !== next.onExportConversation ||
    prev.onExportMessage !== next.onExportMessage
  ) {
    return false
  }
  if (prev.messageResources[prev.message.id] !== next.messageResources[next.message.id]) {
    return false
  }
  const prevResourceId = prev.prevUserMessage?.id
  const nextResourceId = next.prevUserMessage?.id
  if (prevResourceId !== nextResourceId) return false
  if (
    prevResourceId !== undefined &&
    prev.messageResources[prevResourceId] !== next.messageResources[prevResourceId]
  ) {
    return false
  }
  if (prev.urlStatuses[prev.message.id] !== next.urlStatuses[next.message.id]) return false
  if (
    prevResourceId !== undefined &&
    prev.urlStatuses[prevResourceId] !== next.urlStatuses[prevResourceId]
  ) {
    return false
  }
  return true
}

export const MessageItem = memo(function MessageItem({
  message,
  prevUserMessage,
  runOutcome,
  onContinue,
  live,
  messageResources,
  urlStatuses,
  getMessageDisplayInfo,
  onCopy,
  onRevert,
  onDeleteFromHere,
  onRegenerate,
  onFork,
  onExportAll,
  onExportConversation,
  onExportMessage,
}: MessageItemProps) {
  const info = getMessageDisplayInfo(message)
  // Map sender_type to ChatMessage role: "user" stays "user", both "model" and "assistant" become "assistant"
  const role = message.sender_type === 'user' ? 'user' : 'assistant'
  const isUserMessage = message.sender_type === 'user'
  const isAssistantMessage = !isUserMessage

  // Get resources for this message
  const resources = messageResources[message.id] || {
    attachments: [],
    contexts: [],
    steps: [],
  }

  // Separate user vs assistant attachments
  const storedUserAttachments = isUserMessage ? resources.attachments : []
  // Just sent: show the attachments as sent until their stored rows arrive
  const localAttachments = useMessageStore((state) =>
    isUserMessage && message.conversation_id
      ? (state.conversationStates[message.conversation_id]?.localAttachments[message.id] ??
        EMPTY_LOCAL_ATTACHMENTS)
      : EMPTY_LOCAL_ATTACHMENTS
  )
  const showLocalAttachments = localAttachments.length > storedUserAttachments.length
  const userAttachments: UserAttachment[] = showLocalAttachments
    ? localAttachments.map((local) => localAsUserAttachment(local, message.created_at))
    : storedUserAttachments
  const assistantImageAttachments = isAssistantMessage
    ? resources.attachments.filter((a) => a.type === 'file' && a.mime_type?.startsWith('image/'))
    : []

  // Get fetch results for user message - only user-initiated ones (not from search)
  // Search-initiated fetch results should be shown inside SearchResultPreview
  const userFetchResults = isUserMessage
    ? resources.contexts.filter((c) => c.type === 'fetch_result' && c.source_type !== 'search')
    : []

  // Check if this message has a search result (URLs will be shown inside it)
  const hasSearchResult = resources.contexts.some((c) => c.type === 'search_result')
  const messageUrlStatuses = hasSearchResult ? undefined : urlStatuses[message.id]
  const urls = messageUrlStatuses ? Object.keys(messageUrlStatuses) : []

  const hasUserAttachments =
    isUserMessage && (userAttachments.length > 0 || userFetchResults.length > 0 || urls.length > 0)

  // For assistant messages in history, get context and steps from previous user message
  let contextsToShow: ContextEnrichment[] = []
  let searchDecisionSteps: ProcessStep[] = []
  let prevUserMessageId: string | null = null
  if (isAssistantMessage && prevUserMessage) {
    prevUserMessageId = prevUserMessage.id
    const prevResources = messageResources[prevUserMessage.id] || {
      attachments: [],
      contexts: [],
      steps: [],
    }
    // Only show search_result - fetch_results from search are shown inside SearchResultPreview
    contextsToShow = prevResources.contexts.filter((c) => c.type === 'search_result')
    // Show search decisions from previous user message
    searchDecisionSteps = prevResources.steps.filter((s) => s.type === 'search_decision')
  }

  // Check if we have content blocks for interleaved display
  const hasContentBlocks = resources.steps.some(isContentBlock)
  // The web results this reply can cite ([cite:id] markers in its text).
  const storedCitations = useMemo(
    () => citationSources(resources.steps.filter(isToolCall)),
    [resources.steps]
  )
  const liveCitations = live?.citations
  const citations = useMemo(
    () => (liveCitations?.length ? [...storedCitations, ...liveCitations] : storedCitations),
    [storedCitations, liveCitations]
  )

  // Get steps that should be displayed in order (thinking, tool calls, content blocks)
  // At same display_order, thinking steps appear before content blocks
  const orderedSteps = resources.steps
    .filter((s) => isThinkingStep(s) || isToolCall(s) || isContentBlock(s))
    .sort((a, b) => {
      const orderDiff = getDisplayOrder(a) - getDisplayOrder(b)
      if (orderDiff !== 0) return orderDiff
      if (isThinkingStep(a) && !isThinkingStep(b)) return -1
      if (!isThinkingStep(a) && isThinkingStep(b)) return 1
      return 0
    })

  // Group steps (thinking attached to tool calls), then split the run: the
  // process up to the last tool call folds, the answer after it does not.
  const groupedSteps = groupOrderedSteps(orderedSteps)
  const run = splitRunItems(groupedSteps)
  const toStep = (item: GroupedItem): ProcessStepItem => {
    switch (item.kind) {
      case 'tool':
        return {
          kind: 'tool',
          id: item.id,
          toolCall: item.data.toolCall,
          thinkingContent: item.data.thinkingContent,
          streaming: false,
        }
      case 'thinking':
        return { kind: 'thinking', id: item.id, content: item.content, active: false }
      case 'content':
        return { kind: 'content', id: item.id, content: item.content }
    }
  }
  let processSteps = run.fold.map(toStep)
  let afterItems = run.after
  // The reply's text outside the process when it has no content blocks
  let answerText = hasContentBlocks ? '' : message.content
  if (live) {
    if (live.hasToolCalls) {
      // New tool calls come after everything the reply held, so its answer
      // joins the process before them, as in the merged reply.
      const heldText: ProcessStepItem[] = answerText.trim()
        ? [{ kind: 'content', id: `${message.id}-text`, content: answerText }]
        : []
      processSteps = [...processSteps, ...run.after.map(toStep), ...heldText, ...live.processSteps]
      afterItems = []
      answerText = live.finalContent
    } else {
      // The new text carries on the reply's last text, where it stopped.
      processSteps = [...processSteps, ...live.processSteps]
      const last = afterItems[afterItems.length - 1]
      if (hasContentBlocks && last?.kind === 'content') {
        afterItems = [
          ...afterItems.slice(0, -1),
          { ...last, content: last.content + live.finalContent },
        ]
      } else {
        answerText += live.finalContent
      }
    }
  }
  const runTiming = useProcessTimingStore((state) => state.saved[message.id])
  // Not timed in this session: derive it from the stored rows, which only
  // holds for the first reply to the user message (not a regenerate).
  const isFirstReply = useMessageStore((state) => {
    if (!message.conversation_id || isUserMessage) return false
    const siblings =
      state.conversationStates[message.conversation_id]?.siblingGroups[message.parent_id ?? '']
    return !siblings || siblings[0] === message.id
  })
  // The runs' recorded time (summed over continuations) first
  const wallMs =
    message.duration_ms ??
    runTiming?.wallMs ??
    savedWallMs(prevUserMessage?.created_at, message.created_at, isFirstReply)
  const hasAssistantResources = contextsToShow.length > 0 || searchDecisionSteps.length > 0

  // Stable per-row callbacks so memo(ChatMessage) can bail out when this
  // item re-renders for a reason that does not change its own content.
  const messageId = message.id
  const handleRevertClick = useCallback(() => onRevert(messageId), [onRevert, messageId])
  const handleDeleteFromHereClick = useCallback(
    () => onDeleteFromHere(messageId),
    [onDeleteFromHere, messageId]
  )
  const handleForkClick = useCallback(() => onFork(messageId), [onFork, messageId])
  const handleExportConversationClick = useCallback(
    () => onExportConversation(messageId),
    [onExportConversation, messageId]
  )
  const handleExportMessageClick = useCallback(
    () => onExportMessage(messageId),
    [onExportMessage, messageId]
  )
  const handleRegenerateClick = useCallback(
    () => onRegenerate(messageId),
    [onRegenerate, messageId]
  )
  const handleContinueClick = useMemo(
    () => (onContinue ? () => onContinue(messageId) : undefined),
    [onContinue, messageId]
  )

  const renderStep = (item: GroupedItem) => {
    switch (item.kind) {
      case 'tool':
        return (
          <div key={item.id} className="space-y-1.5">
            {item.data.thinkingContent && <ThinkingPreview content={item.data.thinkingContent} />}
            <ToolCallPreview toolCall={item.data.toolCall} />
          </div>
        )
      case 'content':
        return (
          <div
            key={item.id}
            className="text-base text-foreground prose prose-sm dark:prose-invert max-w-none"
          >
            <MarkdownContent content={item.content} />
          </div>
        )
      case 'thinking':
        return <ThinkingPreview key={item.id} content={item.content} />
    }
  }

  // The answer is what stays outside the process: text after it, or the
  // message text when there are no content blocks, or produced images/files.
  const producedFiles = isAssistantMessage
    ? deriveProducedFiles(resources.steps.filter(isToolCall))
    : []
  const hasFinalAnswer =
    afterItems.some((item) => item.kind === 'content' && item.content.trim().length > 0) ||
    answerText.trim().length > 0 ||
    assistantImageAttachments.length > 0 ||
    producedFiles.length > 0

  // Unified header content for assistant messages
  const headerContent =
    isAssistantMessage &&
    (hasAssistantResources || processSteps.length > 0 || afterItems.length > 0 || live) ? (
      <div className="space-y-1.5 mb-2">
        {/* Search decisions first (from previous user message) */}
        {searchDecisionSteps.map((step) => (
          <AttachmentPreview key={step.id} step={step} />
        ))}
        {/* Search results (from previous user message) */}
        {contextsToShow.map((context) => (
          <AttachmentPreview
            key={context.id}
            context={context}
            urlStatuses={
              context.type === 'search_result' && prevUserMessageId
                ? urlStatuses[prevUserMessageId]
                : undefined
            }
            messageId={prevUserMessageId ?? undefined}
          />
        ))}
        {live && message.conversation_id ? (
          <ProcessGroup
            // The live key, so the fold carries over to the merged reply
            // as it does for a new one
            foldKey={liveRunFoldKey(message.conversation_id)}
            live={live.isStreaming || live.isWaitingForAI}
            waiting={live.isWaitingForAI}
            // The reply's earlier runs count too: the time carries on
            startedAt={
              live.startedAt === undefined ? undefined : live.startedAt - (message.duration_ms ?? 0)
            }
            preparing={live.preparing}
            hasAnswer={hasFinalAnswer}
            steps={processSteps}
          />
        ) : (
          processSteps.length > 0 && (
            <ProcessGroup
              foldKey={message.id}
              live={false}
              outcome={runOutcome}
              hasAnswer={hasFinalAnswer}
              steps={processSteps}
              wallMs={wallMs}
            />
          )
        )}
        {afterItems.map(renderStep)}
      </div>
    ) : undefined

  const userAfterContent = isUserMessage ? (
    <>
      {hasUserAttachments && (
        <div className="flex justify-end my-1">
          <div className="max-w-[80%] space-y-1.5">
            {userAttachments.length > 0 && (
              // Chips flow right to left like the mobile message row
              <div className="flex flex-wrap justify-end gap-2">
                {(() => {
                  const imageAttachments = userAttachments.filter(
                    (a) => a.type === 'file' && a.mime_type?.startsWith('image/')
                  )
                  // In-memory attachments only; reused ones load from storage
                  const localById = new Map(
                    showLocalAttachments
                      ? localAttachments
                          .filter((local) => !local.stored)
                          .map((local) => [local.id, local])
                      : []
                  )
                  const allImages: ImageAttachmentData[] = imageAttachments.map((a) => {
                    const local = localById.get(a.id)
                    return local
                      ? { id: a.id, fileName: a.file_name, base64: local.dataUrl }
                      : { id: a.id, fileName: a.file_name, storagePath: a.storage_path }
                  })

                  return userAttachments.map((attachment) => {
                    const isImage =
                      attachment.type === 'file' && attachment.mime_type?.startsWith('image/')
                    const imageIndex = isImage
                      ? imageAttachments.findIndex((img) => img.id === attachment.id)
                      : undefined

                    return (
                      <AttachmentPreview
                        key={attachment.id}
                        userAttachment={attachment}
                        allImages={isImage ? allImages : undefined}
                        currentImageIndex={imageIndex}
                        localData={localById.get(attachment.id)}
                      />
                    )
                  })
                })()}
              </div>
            )}
            {userFetchResults.map((context) => (
              <AttachmentPreview key={context.id} context={context} />
            ))}
            {urls.map((url) => (
              <AttachmentPreview key={url} processingUrl={url} />
            ))}
          </div>
        </div>
      )}
      {message.conversation_id && (
        <div className="flex justify-end mt-0.5">
          <SiblingNavigator conversationId={message.conversation_id} messageId={message.id} />
        </div>
      )}
    </>
  ) : undefined

  const footerContent =
    assistantImageAttachments.length > 0 || runOutcome || producedFiles.length > 0 ? (
      <>
        {producedFiles.length > 0 && (
          <ProducedFilesRow
            files={producedFiles}
            conversationId={message.conversation_id ?? undefined}
            turnId={prevUserMessage?.id}
          />
        )}
        {assistantImageAttachments.length > 0 && (
          <GeneratedImageGallery attachments={assistantImageAttachments} />
        )}
        {runOutcome && (
          <RunOutcomeFooter
            outcome={runOutcome}
            onRetry={handleRegenerateClick}
            onContinue={handleContinueClick}
          />
        )}
      </>
    ) : undefined

  const handleCopyImage = useCallback(async () => {
    if (assistantImageAttachments.length === 0) return
    const firstImage = assistantImageAttachments[0]
    await invoke('copy_image_to_clipboard', {
      storagePath: firstImage.storage_path,
      base64Data: null,
    })
  }, [assistantImageAttachments])

  const handleCopyContentBlocks = useCallback(
    async () => navigator.clipboard.writeText(message.content),
    [message.content]
  )

  const handleDownloadMarkdown = useCallback(async () => {
    try {
      const now = new Date()
      const y = now.getFullYear()
      const m = String(now.getMonth() + 1).padStart(2, '0')
      const d = String(now.getDate()).padStart(2, '0')
      const chars = 'abcdefghijklmnopqrstuvwxyz'
      let suffix = ''
      for (let i = 0; i < 4; i++) suffix += chars[Math.floor(Math.random() * chars.length)]
      const defaultPath = `chatshell-${y}${m}${d}-${suffix}.md`

      const filePath = await save({
        defaultPath,
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      })
      if (filePath) {
        await writeTextFile(filePath, message.content)
      }
    } catch (err) {
      logger.error('Failed to save markdown file:', err)
    }
  }, [message.content])

  return (
    <div
      key={message.id}
      id={`message-${message.id}`}
      data-message-id={message.id}
      style={{
        // Viewport culling: off-screen rows skip layout/paint (they stay
        // mounted, so state and search-jump survive). Without it, scrolling a
        // long history outpaces the webview's tile rasterization and unpainted
        // regions flash white. The estimate only applies before the row's
        // first render; `auto` then pins the last-rendered height.
        contentVisibility: 'auto',
        containIntrinsicSize: `auto ${rowExtentEstimate(message.content)}px`,
      }}
    >
      <CitationSourcesContext.Provider value={citations}>
        <ChatMessage
          role={role}
          content={answerText}
          timestamp={formatTimestamp(message.created_at)}
          displayName={info.displayName}
          senderType={info.senderType}
          modelLogo={info.modelLogo}
          assistantLogo={info.assistantLogo}
          avatarBg={info.avatarBg}
          avatarText={info.avatarText}
          assistantName={info.assistantName}
          assistantRole={info.assistantRole}
          assistantDescription={info.assistantDescription}
          assistantModelName={info.assistantModelName}
          assistantModelId={info.assistantModelId}
          userMessageAlign={CHAT_CONFIG.userMessageAlign}
          userMessageShowBackground={CHAT_CONFIG.userMessageShowBackground}
          headerContent={headerContent}
          headerExtras={
            isAssistantMessage && message.conversation_id ? (
              <SiblingNavigator conversationId={message.conversation_id} messageId={message.id} />
            ) : undefined
          }
          footerContent={footerContent}
          actionsEnd={
            isAssistantMessage && !live && message.generation ? (
              <GenerationSpeedLabel speed={message.generation} />
            ) : undefined
          }
          isStreaming={live?.isStreaming}
          showStreamingIndicator={live?.isWritingText}
          userAfterContent={userAfterContent}
          onCopyOverride={
            assistantImageAttachments.length > 0
              ? handleCopyImage
              : hasContentBlocks
                ? handleCopyContentBlocks
                : undefined
          }
          onCopy={onCopy}
          onRevert={handleRevertClick}
          onDeleteFromHere={handleDeleteFromHereClick}
          onRegenerate={isAssistantMessage ? handleRegenerateClick : undefined}
          onFork={handleForkClick}
          onDownloadMarkdown={handleDownloadMarkdown}
          onExportAll={onExportAll}
          onExportConversation={handleExportConversationClick}
          onExportMessage={handleExportMessageClick}
        />
      </CitationSourcesContext.Provider>
    </div>
  )
}, messageItemPropsEqual)
