import { useMessageStore } from '@/stores/message'
import { useModelStore } from '@/stores/modelStore'
import { useConversationSettingsStore } from '@/stores/conversationSettingsStore'
import type { Assistant, Model } from '@/types'

/** Who continues a reply: a model, or an assistant (with its model). */
export interface ReplyChoice {
  model: Model
  assistant: Assistant | null
}

/** The reply could not be continued; `reason` is a `messages` i18n key. */
export class ContinueReplyError extends Error {
  constructor(readonly reason: 'providerConfigNotFound') {
    super(reason)
  }
}

/**
 * Continue the cut-off reply `messageId` with `choice`, under the
 * conversation's settings. Shared by the Continue button and automatic
 * continuation.
 */
export async function continueReplyWith(
  conversationId: string,
  messageId: string,
  choice: ReplyChoice
): Promise<void> {
  const provider = useModelStore.getState().getProviderById(choice.model.provider_id)
  if (!provider) throw new ContinueReplyError('providerConfigNotFound')
  const settingsStore = useConversationSettingsStore.getState()
  const settings =
    settingsStore.getSettings(conversationId) ?? (await settingsStore.loadSettings(conversationId))
  await useMessageStore
    .getState()
    .continueMessage(
      conversationId,
      messageId,
      provider.provider_type,
      choice.model.model_id,
      provider.api_key,
      provider.base_url,
      provider.api_style,
      choice.assistant ? undefined : choice.model.id,
      choice.assistant?.id,
      settings?.contextMessageCount ?? undefined
    )
}
