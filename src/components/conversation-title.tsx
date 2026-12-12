import { useTypewriterTitle } from '@/components/message-list-item/useTypewriterTitle'

/**
 * The open conversation's title in the page header. Like the sidebar row,
 * the first real title types in over the placeholder (the auto-generated
 * title arriving); renames and other changes apply at once. Render it keyed
 * by conversation, so switching conversations never reads as a new title.
 */
export function ConversationTitle({ title, placeholder }: { title: string; placeholder: string }) {
  return <>{useTypewriterTitle(title || placeholder, placeholder)}</>
}
