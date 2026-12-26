import { useState, useMemo } from 'react'
import { useLiveRun } from './hooks/useLiveRun'
import { ChatMessage } from '@/components/chat-message'
import { CitationSourcesContext } from '@/components/markdown-content'
import {
  AttachmentPreview,
  ImageLightbox,
  type ImageAttachmentData,
} from '@/components/attachment-preview'
import { liveRunFoldKey } from '@/stores/runFoldStore'
import type { Message, UrlStatus } from '@/types'
import type { MessageResources } from '@/types/message-resources'
import { CHAT_CONFIG } from './utils'
import type { DisplayInfo } from './hooks'
import { useTranslation } from 'react-i18next'
import { ProcessGroup } from './ProcessGroup'

interface StreamingMessageProps {
  conversationId: string
  /** Last user message of the loaded window; assistant resources hang off it. */
  lastUserMessage: Message | null
  messageResources: Record<string, MessageResources>
  urlStatuses: Record<string, Record<string, UrlStatus>>
  getDisplayInfo: () => DisplayInfo
  onCopy: () => void
  onExportAll: () => void
  onExportConversation: () => void
  onExportMessage: () => void
}

export function StreamingMessage({
  conversationId,
  lastUserMessage,
  messageResources,
  urlStatuses,
  getDisplayInfo,
  onCopy,
  onExportAll,
  onExportConversation,
  onExportMessage,
}: StreamingMessageProps) {
  const { t } = useTranslation('chat')
  const {
    processSteps,
    finalContent,
    isWritingText,
    isStreaming,
    isWaitingForAI,
    startedAt,
    preparing,
    streamingImages,
    citations,
  } = useLiveRun(conversationId)
  const info = getDisplayInfo()

  // Get resources for the last user message (passed in by the parent; the
  // parent already searched the low-frequency messages window)
  const lastUserResources = lastUserMessage
    ? messageResources[lastUserMessage.id] || {
        attachments: [],
        contexts: [],
        steps: [],
      }
    : { attachments: [], contexts: [], steps: [] }

  // Only get search results - fetch results from search are shown inside SearchResultPreview
  const searchResultContexts = lastUserResources.contexts.filter((c) => c.type === 'search_result')
  // Search decisions stored with earlier messages
  const searchDecisionSteps = lastUserResources.steps.filter((s) => s.type === 'search_decision')

  // The turn header is the first line from submit on: the pre-token
  // spinner alone, then "Thinking/Working for X seconds" on the same
  // line, so nothing above the reply disappears.
  const streamingHeaderContent = (
    <div className="space-y-1.5 mb-2">
      <ProcessGroup
        foldKey={liveRunFoldKey(conversationId)}
        live={isStreaming || isWaitingForAI}
        waiting={isWaitingForAI}
        startedAt={startedAt}
        hasAnswer={finalContent.trim().length > 0 || streamingImages.length > 0}
        steps={processSteps}
        preparing={preparing}
      />
      {searchDecisionSteps.map((step) => (
        <AttachmentPreview key={step.id} step={step} />
      ))}
      {/* Search results (fetch results from search are shown inside) */}
      {searchResultContexts.map((context) => (
        <AttachmentPreview
          key={context.id}
          context={context}
          urlStatuses={lastUserMessage ? urlStatuses[lastUserMessage.id] : undefined}
          messageId={lastUserMessage?.id}
        />
      ))}
    </div>
  )

  const contentWithImages = finalContent

  const streamingImageData: ImageAttachmentData[] = useMemo(
    () =>
      streamingImages.map((url, i) => ({
        id: `streaming-${i}`,
        fileName: `generated-image-${i + 1}.png`,
        base64: url,
      })),
    [streamingImages]
  )

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)

  const streamingImagesContent =
    streamingImageData.length > 0 ? (
      <div className="flex flex-wrap gap-3 mt-3">
        {streamingImageData.map((img, index) => (
          <button
            key={img.id}
            type="button"
            onClick={() => setLightboxIndex(index)}
            className="cursor-pointer rounded-lg overflow-hidden hover:opacity-90 transition-opacity"
          >
            <img
              src={img.base64}
              alt={img.fileName}
              className="max-w-full md:max-w-[512px] h-auto rounded-lg shadow-sm"
              loading="lazy"
            />
          </button>
        ))}
        {lightboxIndex !== null && (
          <ImageLightbox
            images={streamingImageData}
            initialIndex={lightboxIndex}
            onClose={() => setLightboxIndex(null)}
          />
        )}
      </div>
    ) : null

  return (
    <CitationSourcesContext.Provider value={citations}>
      <ChatMessage
        key={isWaitingForAI ? 'waiting' : 'streaming'}
        role="assistant"
        content={contentWithImages}
        timestamp={t('now')}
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
        isLoading={isWaitingForAI}
        // The waiting state lives in the turn header above
        loadingContent={isWaitingForAI ? <></> : undefined}
        isStreaming={isStreaming}
        showStreamingIndicator={isWritingText}
        headerContent={streamingHeaderContent}
        footerContent={streamingImagesContent}
        onCopy={onCopy}
        onExportAll={onExportAll}
        onExportConversation={onExportConversation}
        onExportMessage={onExportMessage}
      />
    </CitationSourcesContext.Provider>
  )
}
