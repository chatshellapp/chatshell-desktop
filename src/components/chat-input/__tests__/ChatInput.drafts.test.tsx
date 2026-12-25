import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import i18n from '@/lib/i18n'
import { ChatInput } from '../ChatInput'
import { useConversationStore } from '@/stores/conversation'
import { useComposerDraftStore } from '@/stores/composerDraftStore'
import { useConversationSettingsStore } from '@/stores/conversationSettingsStore'
import { useModelStore } from '@/stores/modelStore'
import { useAssistantStore } from '@/stores/assistantStore'
import { resetSentSelection } from '@/stores/conversation/selection'
import type {
  Conversation,
  ConversationParticipant,
  ConversationSettingsResponse,
  Model,
  Provider,
  ReplySender,
} from '@/types'

void i18n

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

const NOW = '2026-01-01T00:00:00Z'

const provider: Provider = {
  id: 'provider-1',
  name: 'Acme',
  provider_type: 'custom_openai',
  base_url: 'http://127.0.0.1:18080/llm/v1',
  is_enabled: true,
  created_at: NOW,
  updated_at: NOW,
}

const model = (id: string, name: string): Model => ({
  id,
  provider_id: provider.id,
  name,
  model_id: id,
  is_starred: false,
  is_deleted: false,
  created_at: NOW,
  updated_at: NOW,
})

const first = model('model-1', 'Acme One')
const second = model('model-2', 'Acme Two')

const oldConversation: Conversation = {
  id: 'conv-old',
  title: 'Old conversation',
  created_at: NOW,
  updated_at: NOW,
}

const oldParticipant: ConversationParticipant = {
  id: 'p-1',
  conversation_id: oldConversation.id,
  participant_type: 'model',
  participant_id: first.id,
  role: 'member',
  status: 'active',
  joined_at: NOW,
}

const settingsResponse = (conversationId: string): ConversationSettingsResponse => ({
  conversation_id: conversationId,
  use_provider_defaults: true,
  use_custom_parameters: false,
  parameter_overrides: {},
  context_message_count: null,
  selected_preset_id: null,
  system_prompt_mode: 'none',
  selected_system_prompt_id: null,
  custom_system_prompt: null,
  user_prompt_mode: 'none',
  selected_user_prompt_id: null,
  custom_user_prompt: null,
  enabled_mcp_server_ids: [],
  enabled_skill_ids: [],
  working_directory: null,
  permission_mode: 'yolo',
  reasoning_level: null,
})

/** The old conversation's reply came from the first model. */
const recentSenders: ReplySender[] = [
  { sender_type: 'model', sender_id: first.id, last_reply_at: NOW },
]

/** Backend for the scenario; everything else the composer loads is empty. */
function mockBackend() {
  vi.mocked(invoke).mockImplementation((async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case 'list_recent_reply_senders':
        return recentSenders
      case 'get_conversation':
        return args?.id === oldConversation.id ? oldConversation : null
      case 'list_conversation_participants':
        return args?.conversationId === oldConversation.id ? [oldParticipant] : []
      case 'get_conversation_settings':
      case 'update_conversation_settings':
      case 'reset_conversation_tools_to_global':
        return settingsResponse(args?.conversationId as string)
      default:
        return []
    }
  }) as typeof invoke)
}

const textarea = () =>
  screen.getByPlaceholderText(i18n.t('chat:typeMessage')) as HTMLTextAreaElement

beforeEach(async () => {
  await i18n.changeLanguage('en')
  vi.mocked(invoke).mockReset()
  mockBackend()
  resetSentSelection()
  useComposerDraftStore.setState({ drafts: {} })
  useModelStore.setState({ models: [first, second], providers: [provider] })
  useAssistantStore.setState({ assistants: [] })
  useConversationSettingsStore.setState({ settings: {}, loading: {}, error: null, drafts: {} })
  useConversationStore.setState({
    conversations: [oldConversation],
    currentConversation: null,
    draftConversation: null,
    currentParticipants: [],
    selectedModel: null,
    selectedAssistant: null,
    pendingInput: null,
  })
})

describe('ChatInput drafts', () => {
  it('keeps the new chat text and model across viewing an old conversation', async () => {
    const store = useConversationStore.getState()
    const draft = await act(() => store.openDraftConversation())
    render(<ChatInput />)

    // A new chat starts on the model of the latest reply
    expect(useConversationStore.getState().selectedModel?.id).toBe(first.id)

    // Type, then switch the model (what the model picker calls)
    fireEvent.change(textarea(), { target: { value: 'draft question' } })
    act(() => useConversationStore.getState().setSelectedModel(second))
    expect(textarea().value).toBe('draft question')

    // View the old conversation: its own (empty) input and its own model
    await act(() => useConversationStore.getState().selectConversation(oldConversation.id))
    expect(useConversationStore.getState().currentConversation?.id).toBe(oldConversation.id)
    expect(textarea().value).toBe('')
    expect(useConversationStore.getState().selectedModel?.id).toBe(first.id)

    // Back to the new chat: the same draft, its text and its model
    const reopened = await act(() => useConversationStore.getState().openDraftConversation())
    expect(reopened.id).toBe(draft.id)
    expect(textarea().value).toBe('draft question')
    expect(useConversationStore.getState().selectedModel?.id).toBe(second.id)
  })

  it('turns spell checking off, so macOS does not rewrite quotes and dashes', async () => {
    await act(() => useConversationStore.getState().openDraftConversation())
    render(<ChatInput />)
    expect(textarea().getAttribute('spellcheck')).toBe('false')
  })

  it('keeps text typed in an old conversation separate from the new chat', async () => {
    await act(() => useConversationStore.getState().openDraftConversation())
    render(<ChatInput />)
    fireEvent.change(textarea(), { target: { value: 'for the new chat' } })

    await act(() => useConversationStore.getState().selectConversation(oldConversation.id))
    fireEvent.change(textarea(), { target: { value: 'for the old one' } })

    await act(() => useConversationStore.getState().openDraftConversation())
    expect(textarea().value).toBe('for the new chat')

    await act(() => useConversationStore.getState().selectConversation(oldConversation.id))
    expect(textarea().value).toBe('for the old one')
  })
})
