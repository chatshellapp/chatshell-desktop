import { memo } from 'react'
import { MessageSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { MessageListItem } from '@/components/message-list-item'
import { useConversationStore } from '@/stores/conversation'
import { useMessageStore } from '@/stores/message'
import { useModelStore } from '@/stores/modelStore'
import { formatConversationTimestamp } from '@/lib/utils'
import { buildConversationAvatars } from '@/lib/conversation-avatars'
import { localizePreview } from '@/lib/message-preview'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import type { Conversation, ParticipantSummary } from '@/types'

const NO_PARTICIPANTS: ParticipantSummary[] = []

interface ConversationListProps {
  conversationParticipantsMap: Map<string, ParticipantSummary[]>
  onConversationClick: (conversationId: string) => void
  onGenerateTitle?: (conversationId: string) => void
  onEditTitle?: (conversationId: string, newTitle: string) => void
  onDelete?: (conversationId: string) => void
}

export function ConversationList({
  conversationParticipantsMap,
  onConversationClick,
  onGenerateTitle,
  onEditTitle,
  onDelete,
}: ConversationListProps) {
  const { t } = useTranslation('sidebar')
  const conversations = useConversationStore((state) => state.conversations)
  const currentConversation = useConversationStore((state) => state.currentConversation)

  if (conversations.length === 0) {
    return (
      <div className="p-2">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MessageSquare />
            </EmptyMedia>
            <EmptyTitle>{t('noConversations')}</EmptyTitle>
            <EmptyDescription>{t('startChatting')}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  return (
    <div className="space-y-1 p-2">
      {conversations.map((conversation) => (
        <ConversationRow
          key={conversation.id}
          conversation={conversation}
          participants={conversationParticipantsMap.get(conversation.id) ?? NO_PARTICIPANTS}
          isActive={currentConversation?.id === conversation.id}
          onConversationClick={onConversationClick}
          onGenerateTitle={onGenerateTitle}
          onEditTitle={onEditTitle}
          onDelete={onDelete}
        />
      ))}
    </div>
  )
}

interface ConversationRowProps {
  conversation: Conversation
  participants: ParticipantSummary[]
  isActive: boolean
  onConversationClick: (conversationId: string) => void
  onGenerateTitle?: (conversationId: string) => void
  onEditTitle?: (conversationId: string, newTitle: string) => void
  onDelete?: (conversationId: string) => void
}

// Memoized: the list reloads after every reply (and re-fetches participants),
// and re-rendering all rows each time blocked the main thread long enough to
// stall the reply's fold animation. Rows whose conversation, participants and
// flags kept their identity skip the render.
const ConversationRow = memo(function ConversationRow({
  conversation,
  participants,
  isActive,
  onConversationClick,
  onGenerateTitle,
  onEditTitle,
  onDelete,
}: ConversationRowProps) {
  const { t: tChat } = useTranslation('chat')
  const getModelById = useModelStore((state) => state.getModelById)
  // Primitive selector: the row re-renders only when this conversation's
  // streaming flag flips, not on every throttled token batch.
  const isStreaming = useMessageStore(
    (state) => state.conversationStates[conversation.id]?.isStreaming ?? false
  )

  const avatars = buildConversationAvatars(participants, getModelById)

  const displayAvatars =
    avatars.length > 0
      ? avatars
      : [
          {
            type: 'text' as const,
            text: '',
            fallback: '',
            isPlaceholder: true,
          },
        ]

  // Translate block labels before cutting, so no marker is cut in half
  const preview = conversation.last_message
    ? localizePreview(conversation.last_message, tChat)
    : undefined
  const lastMessage = preview
    ? preview.length > 50
      ? preview.substring(0, 50) + '...'
      : preview
    : tChat('noMessages')

  const placeholderTitle = tChat('newConversation')

  return (
    <MessageListItem
      avatars={displayAvatars}
      summary={conversation.title || placeholderTitle}
      placeholderTitle={placeholderTitle}
      timestamp={formatConversationTimestamp(conversation.updated_at)}
      lastMessage={lastMessage}
      isActive={isActive}
      isStreaming={isStreaming}
      onClick={() => onConversationClick(conversation.id)}
      onGenerateTitle={onGenerateTitle ? () => onGenerateTitle(conversation.id) : undefined}
      onEditTitle={
        onEditTitle ? (newTitle: string) => onEditTitle(conversation.id, newTitle) : undefined
      }
      onDelete={onDelete ? () => onDelete(conversation.id) : undefined}
    />
  )
})
