import { describe, it, expect, beforeEach, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { useConversationStore } from '../conversation'
import { useModelStore } from '../modelStore'
import { useAssistantStore } from '../assistantStore'
import { useConversationSettingsStore } from '../conversationSettingsStore'
import { useComposerDraftStore } from '../composerDraftStore'
import { noteSentSelection, resetSentSelection } from '../conversation/selection'
import type {
  Conversation,
  Model,
  Assistant,
  Provider,
  ReplySender,
  ConversationParticipant,
  ConversationSettingsResponse,
} from '@/types'

// Mock Tauri invoke
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}))

// Mock logger to avoid console noise
vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

const mockInvoke = vi.mocked(invoke)

const createMockConversation = (id: string, title: string): Conversation => ({
  id,
  title,
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
})

const createMockModel = (id: string, name: string): Model => ({
  id,
  provider_id: 'provider-1',
  name,
  model_id: name.toLowerCase(),
  is_starred: false,
  is_deleted: false,
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
})

const createMockProvider = (overrides: Partial<Provider> = {}): Provider => ({
  id: 'provider-1',
  name: 'OpenAI',
  provider_type: 'openai',
  is_enabled: true,
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
  ...overrides,
})

const replySender = (senderType: 'model' | 'assistant', senderId: string): ReplySender => ({
  sender_type: senderType,
  sender_id: senderId,
  last_reply_at: '2024-01-01T00:00:00Z',
})

const createMockAssistant = (id: string, name: string): Assistant => ({
  id,
  name,
  model_id: 'model-1',
  system_prompt: 'You are helpful',
  avatar_type: 'text',
  tool_ids: [],
  skill_ids: [],
  is_starred: false,
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
})

describe('useConversationStore', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Reset store state to initial values
    useConversationStore.setState({
      conversations: [],
      currentConversation: null,
      currentParticipants: [],
      selectedModel: null,
      selectedAssistant: null,
      isFirstConversationSinceStartup: true,
      isLoading: false,
      error: null,
    })
  })

  describe('initial state', () => {
    it('should have empty conversations array', () => {
      const state = useConversationStore.getState()
      expect(state.conversations).toEqual([])
    })

    it('should have no current conversation initially', () => {
      const state = useConversationStore.getState()
      expect(state.currentConversation).toBeNull()
    })

    it('should not be loading initially', () => {
      const state = useConversationStore.getState()
      expect(state.isLoading).toBe(false)
    })

    it('should have no error initially', () => {
      const state = useConversationStore.getState()
      expect(state.error).toBeNull()
    })

    it('should have no selected model or assistant initially', () => {
      const state = useConversationStore.getState()
      expect(state.selectedModel).toBeNull()
      expect(state.selectedAssistant).toBeNull()
    })
  })

  describe('loadConversations', () => {
    it('should populate conversations on successful load', async () => {
      const mockConversations: Conversation[] = [
        createMockConversation('conv-1', 'Test Conversation 1'),
        createMockConversation('conv-2', 'Test Conversation 2'),
      ]
      mockInvoke.mockResolvedValue(mockConversations)

      await useConversationStore.getState().loadConversations()

      expect(mockInvoke).toHaveBeenCalledWith('list_conversations')
      expect(useConversationStore.getState().conversations).toEqual(mockConversations)
      expect(useConversationStore.getState().isLoading).toBe(false)
      expect(useConversationStore.getState().error).toBeNull()
    })

    it('should set error on failed load', async () => {
      const errorMessage = 'Failed to load conversations'
      mockInvoke.mockRejectedValue(new Error(errorMessage))

      await useConversationStore.getState().loadConversations()

      expect(useConversationStore.getState().conversations).toEqual([])
      expect(useConversationStore.getState().isLoading).toBe(false)
      expect(useConversationStore.getState().error).toContain(errorMessage)
    })
  })

  describe('createConversation', () => {
    it('should create a new conversation and add to store', async () => {
      const newConversation = createMockConversation('new-conv', '')
      mockInvoke.mockResolvedValue(newConversation)

      const result = await useConversationStore.getState().createConversation('')

      expect(mockInvoke).toHaveBeenCalledWith('create_conversation', {
        req: { title: '' },
      })
      expect(result).toEqual(newConversation)
      expect(useConversationStore.getState().conversations).toContainEqual(newConversation)
    })

    it('should add new conversation at the beginning of the list', async () => {
      const existingConversation = createMockConversation('existing', 'Existing')
      useConversationStore.setState({ conversations: [existingConversation] })

      const newConversation = createMockConversation('new-conv', '')
      mockInvoke.mockResolvedValue(newConversation)

      await useConversationStore.getState().createConversation('')

      const conversations = useConversationStore.getState().conversations
      expect(conversations[0]).toEqual(newConversation)
      expect(conversations[1]).toEqual(existingConversation)
    })

    it('should throw and set error on failure', async () => {
      const errorMessage = 'Failed to create conversation'
      mockInvoke.mockRejectedValue(new Error(errorMessage))

      await expect(useConversationStore.getState().createConversation('Test')).rejects.toThrow()

      expect(useConversationStore.getState().error).toContain(errorMessage)
    })
  })

  describe('updateConversation', () => {
    it('should update conversation title', async () => {
      const conversation = createMockConversation('conv-1', 'Old Title')
      useConversationStore.setState({ conversations: [conversation] })

      const updatedConversation = { ...conversation, title: 'New Title' }
      mockInvoke.mockResolvedValue(updatedConversation)

      const result = await useConversationStore.getState().updateConversation('conv-1', 'New Title')

      expect(mockInvoke).toHaveBeenCalledWith('update_conversation', {
        id: 'conv-1',
        title: 'New Title',
      })
      expect(result.title).toBe('New Title')
      expect(useConversationStore.getState().conversations[0].title).toBe('New Title')
    })

    it('should update currentConversation if it matches', async () => {
      const conversation = createMockConversation('conv-1', 'Old Title')
      useConversationStore.setState({
        conversations: [conversation],
        currentConversation: conversation,
      })

      const updatedConversation = { ...conversation, title: 'New Title' }
      mockInvoke.mockResolvedValue(updatedConversation)

      await useConversationStore.getState().updateConversation('conv-1', 'New Title')

      expect(useConversationStore.getState().currentConversation?.title).toBe('New Title')
    })
  })

  describe('deleteConversation', () => {
    it('should delete conversation and remove from store', async () => {
      const conversation = createMockConversation('conv-1', 'Test')
      useConversationStore.setState({ conversations: [conversation] })
      mockInvoke.mockResolvedValue(undefined)

      await useConversationStore.getState().deleteConversation('conv-1')

      expect(mockInvoke).toHaveBeenCalledWith('delete_conversation', { id: 'conv-1' })
      expect(useConversationStore.getState().conversations).toHaveLength(0)
    })

    it('should clear currentConversation if deleted', async () => {
      const conversation = createMockConversation('conv-1', 'Test')
      useConversationStore.setState({
        conversations: [conversation],
        currentConversation: conversation,
      })
      mockInvoke.mockResolvedValue(undefined)

      await useConversationStore.getState().deleteConversation('conv-1')

      expect(useConversationStore.getState().currentConversation).toBeNull()
    })
  })

  describe('setCurrentConversation', () => {
    it('should set current conversation', () => {
      const conversation = createMockConversation('conv-1', 'Test')

      useConversationStore.getState().setCurrentConversation(conversation)

      expect(useConversationStore.getState().currentConversation).toEqual(conversation)
    })

    it('should clear current conversation when set to null', () => {
      const conversation = createMockConversation('conv-1', 'Test')
      useConversationStore.setState({ currentConversation: conversation })

      useConversationStore.getState().setCurrentConversation(null)

      expect(useConversationStore.getState().currentConversation).toBeNull()
    })
  })

  describe('setSelectedModel', () => {
    it('should set selected model and clear assistant', () => {
      const model = createMockModel('model-1', 'GPT-4')

      useConversationStore.getState().setSelectedModel(model)

      const state = useConversationStore.getState()
      expect(state.selectedModel).toEqual(model)
      expect(state.selectedAssistant).toBeNull()
    })

    it("keeps the pick in the current conversation's draft", () => {
      useConversationStore.setState({ currentConversation: createMockConversation('conv-1', 'A') })
      const model = createMockModel('model-1', 'GPT-4')

      useConversationStore.getState().setSelectedModel(model)

      expect(useComposerDraftStore.getState().drafts['conv-1']?.selection).toEqual({
        kind: 'model',
        id: 'model-1',
      })
    })

    it('should not select soft-deleted model', () => {
      const deletedModel = { ...createMockModel('model-1', 'GPT-4'), is_deleted: true }

      useConversationStore.getState().setSelectedModel(deletedModel)

      const state = useConversationStore.getState()
      expect(state.selectedModel).toBeNull()
    })

    it('should clear selection when set to null', () => {
      const model = createMockModel('model-1', 'GPT-4')
      useConversationStore.setState({ selectedModel: model })

      useConversationStore.getState().setSelectedModel(null)

      expect(useConversationStore.getState().selectedModel).toBeNull()
    })
  })

  describe('setSelectedAssistant', () => {
    it('should set selected assistant and clear model', () => {
      const assistant: Assistant = {
        id: 'assistant-1',
        name: 'My Assistant',
        model_id: 'model-1',
        system_prompt: 'You are helpful',
        avatar_type: 'text',
        tool_ids: [],
        skill_ids: [],
        is_starred: false,
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-01T00:00:00Z',
      }
      const model = createMockModel('model-1', 'GPT-4')
      useConversationStore.setState({ selectedModel: model })

      useConversationStore.getState().setSelectedAssistant(assistant)

      const state = useConversationStore.getState()
      expect(state.selectedAssistant).toEqual(assistant)
      expect(state.selectedModel).toBeNull()
    })
  })

  describe('getCurrentModel', () => {
    it('should return selected model when set', () => {
      const model = createMockModel('model-1', 'GPT-4')
      useConversationStore.setState({ selectedModel: model })

      const currentModel = useConversationStore.getState().getCurrentModel()

      expect(currentModel).toEqual(model)
    })

    it('should return null when no model selected', () => {
      const currentModel = useConversationStore.getState().getCurrentModel()

      expect(currentModel).toBeNull()
    })
  })
})

const createMockParticipant = (
  id: string,
  participantType: string,
  participantId?: string
): ConversationParticipant => ({
  id,
  conversation_id: 'conv-1',
  participant_type: participantType,
  participant_id: participantId,
  role: 'member',
  status: 'active',
  joined_at: '2024-01-01T00:00:00Z',
})

const createBackendSettingsResponse = (conversationId: string): ConversationSettingsResponse => ({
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

describe('useConversationStore participants and selection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useConversationStore.setState({
      conversations: [],
      currentConversation: null,
      currentParticipants: [],
      selectedModel: null,
      selectedAssistant: null,
      isFirstConversationSinceStartup: true,
      isLoading: false,
      error: null,
      pendingInput: null,
    })
    useModelStore.setState({
      models: [],
      providers: [createMockProvider()],
      isLoading: false,
      error: null,
    })
    useComposerDraftStore.setState({ drafts: {} })
    resetSentSelection()
    useAssistantStore.setState({
      assistants: [],
      currentAssistant: null,
      lastCreatedModelId: null,
      isLoading: false,
      error: null,
    })
    useConversationSettingsStore.setState({ settings: {}, loading: {}, error: null })
  })

  /** Route invoke() by command name so dynamic store imports resolve */
  function mockInvokeByCommand(results: Record<string, unknown>) {
    mockInvoke.mockImplementation(((cmd: string) =>
      cmd in results
        ? results[cmd]
        : Promise.reject(new Error(`unexpected command ${cmd}`))) as never)
  }

  function selectMocks(
    conversationId = 'conv-1',
    participants: ConversationParticipant[] = [],
    recentSenders: ReplySender[] = []
  ) {
    mockInvokeByCommand({
      list_recent_reply_senders: recentSenders,
      get_conversation: createMockConversation(conversationId, 'Selected'),
      list_conversation_participants: participants,
      get_conversation_settings: createBackendSettingsResponse(conversationId),
      reset_conversation_tools_to_global: createBackendSettingsResponse(conversationId),
    })
  }

  describe('selectConversation', () => {
    it('selects the model of the last joined model participant', async () => {
      const model = createMockModel('model-1', 'GPT-4')
      useModelStore.setState({ models: [model] })
      selectMocks('conv-1', [
        createMockParticipant('p-1', 'model', 'model-1'),
        createMockParticipant('p-2', 'model', 'model-1'),
      ])

      await useConversationStore.getState().selectConversation('conv-1')

      const state = useConversationStore.getState()
      expect(state.currentConversation?.id).toBe('conv-1')
      expect(state.currentParticipants).toHaveLength(2)
      expect(state.selectedModel?.id).toBe('model-1')
      expect(state.selectedAssistant).toBeNull()
    })

    it('selects an assistant participant from the assistant store', async () => {
      const assistant = createMockAssistant('assistant-1', 'Helper')
      useAssistantStore.setState({ assistants: [assistant] })
      selectMocks('conv-1', [createMockParticipant('p-1', 'assistant', 'assistant-1')])

      await useConversationStore.getState().selectConversation('conv-1')

      expect(useConversationStore.getState().selectedAssistant?.id).toBe('assistant-1')
      expect(useConversationStore.getState().selectedModel).toBeNull()
    })

    it('ignores a participant whose model is soft-deleted', async () => {
      const deletedModel = { ...createMockModel('model-1', 'GPT-4'), is_deleted: true }
      useModelStore.setState({ models: [deletedModel] })
      selectMocks('conv-1', [createMockParticipant('p-1', 'model', 'model-1')])

      await useConversationStore.getState().selectConversation('conv-1')

      const state = useConversationStore.getState()
      expect(state.selectedModel).toBeNull()
      expect(state.selectedAssistant).toBeNull()
    })

    it('uses the most recent reply sender when the conversation has no participants', async () => {
      useModelStore.setState({ models: [createMockModel('model-9', 'Recent')] })
      selectMocks('conv-1', [], [replySender('model', 'model-9')])

      await useConversationStore.getState().selectConversation('conv-1')

      expect(useConversationStore.getState().selectedModel?.id).toBe('model-9')
    })

    it('uses an assistant that wrote the most recent reply', async () => {
      useModelStore.setState({ models: [createMockModel('model-1', 'GPT')] })
      useAssistantStore.setState({ assistants: [createMockAssistant('assistant-9', 'Helper')] })
      selectMocks('conv-1', [], [replySender('assistant', 'assistant-9')])

      await useConversationStore.getState().selectConversation('conv-1')

      expect(useConversationStore.getState().selectedAssistant?.id).toBe('assistant-9')
    })

    it('skips recent reply senders that can no longer be used', async () => {
      useModelStore.setState({
        models: [
          { ...createMockModel('model-deleted', 'Gone'), is_deleted: true },
          { ...createMockModel('model-off', 'Off'), provider_id: 'provider-off' },
          createMockModel('model-ok', 'Usable'),
        ],
        providers: [
          createMockProvider(),
          createMockProvider({ id: 'provider-off', is_enabled: false }),
        ],
      })
      selectMocks(
        'conv-1',
        [],
        [
          replySender('model', 'model-deleted'),
          replySender('model', 'model-off'),
          replySender('assistant', 'assistant-missing'),
          replySender('model', 'model-ok'),
        ]
      )

      await useConversationStore.getState().selectConversation('conv-1')

      expect(useConversationStore.getState().selectedModel?.id).toBe('model-ok')
    })

    it("restores a model picked in the conversation's draft over its own", async () => {
      useModelStore.setState({
        models: [createMockModel('model-1', 'GPT-4'), createMockModel('model-2', 'Claude')],
      })
      useComposerDraftStore.getState().setSelection('conv-1', { kind: 'model', id: 'model-2' })
      selectMocks('conv-1', [createMockParticipant('p-1', 'model', 'model-1')])

      await useConversationStore.getState().selectConversation('conv-1')

      expect(useConversationStore.getState().selectedModel?.id).toBe('model-2')
    })

    it('does not change the new-conversation default when only viewing', async () => {
      useModelStore.setState({ models: [createMockModel('model-1', 'GPT-4')] })
      selectMocks('conv-1', [createMockParticipant('p-1', 'model', 'model-1')])

      await useConversationStore.getState().selectConversation('conv-1')

      expect(useComposerDraftStore.getState().drafts['conv-1']).toBeUndefined()
    })

    it('clears the selection and resets conversation tools when nothing is available', async () => {
      selectMocks('conv-1', [])

      await useConversationStore.getState().selectConversation('conv-1')

      const state = useConversationStore.getState()
      expect(state.selectedModel).toBeNull()
      expect(state.selectedAssistant).toBeNull()
      expect(mockInvoke).toHaveBeenCalledWith(
        'reset_conversation_tools_to_global',
        expect.objectContaining({ conversationId: 'conv-1' })
      )
    })

    it('clears the current conversation when the backend returns null', async () => {
      const conv = createMockConversation('conv-1', 'Old')
      useConversationStore.setState({ currentConversation: conv, currentParticipants: [] })
      mockInvokeByCommand({ get_conversation: null })

      await useConversationStore.getState().selectConversation('missing')

      expect(useConversationStore.getState().currentConversation).toBeNull()
      expect(useConversationStore.getState().currentParticipants).toEqual([])
    })

    it('records the error when loading the conversation fails', async () => {
      mockInvoke.mockRejectedValue(new Error('db unavailable'))

      await useConversationStore.getState().selectConversation('conv-1')

      expect(useConversationStore.getState().error).toContain('db unavailable')
      expect(useConversationStore.getState().currentConversation).toBeNull()
    })
  })

  describe('loadParticipants', () => {
    it('stores the participants of the current conversation', async () => {
      const participants = [createMockParticipant('p-1', 'model', 'model-1')]
      mockInvoke.mockResolvedValue(participants)

      await useConversationStore.getState().loadParticipants('conv-1')

      expect(mockInvoke).toHaveBeenCalledWith('list_conversation_participants', {
        conversationId: 'conv-1',
      })
      expect(useConversationStore.getState().currentParticipants).toEqual(participants)
    })

    it('sets the error state on failure', async () => {
      mockInvoke.mockRejectedValue(new Error('no such conversation'))

      await useConversationStore.getState().loadParticipants('conv-1')

      expect(useConversationStore.getState().error).toContain('no such conversation')
    })
  })

  describe('addParticipant', () => {
    it('appends the created participant', async () => {
      const participant = createMockParticipant('p-1', 'model', 'model-1')
      mockInvoke.mockResolvedValue(participant)

      await useConversationStore.getState().addParticipant('conv-1', 'model', 'model-1', 'GPT-4')

      expect(mockInvoke).toHaveBeenCalledWith('add_conversation_participant', {
        req: {
          conversation_id: 'conv-1',
          participant_type: 'model',
          participant_id: 'model-1',
          display_name: 'GPT-4',
        },
      })
      expect(useConversationStore.getState().currentParticipants).toEqual([participant])
    })

    it('throws and records the error on failure', async () => {
      mockInvoke.mockRejectedValue(new Error('insert failed'))

      await expect(
        useConversationStore.getState().addParticipant('conv-1', 'model')
      ).rejects.toThrow('insert failed')

      expect(useConversationStore.getState().error).toContain('insert failed')
    })
  })

  describe('removeParticipant', () => {
    it('drops the participant from the list', async () => {
      useConversationStore.setState({
        currentParticipants: [
          createMockParticipant('p-1', 'model', 'model-1'),
          createMockParticipant('p-2', 'assistant', 'assistant-1'),
        ],
      })
      mockInvoke.mockResolvedValue(undefined)

      await useConversationStore.getState().removeParticipant('p-1')

      expect(mockInvoke).toHaveBeenCalledWith('remove_conversation_participant', { id: 'p-1' })
      expect(useConversationStore.getState().currentParticipants.map((p) => p.id)).toEqual(['p-2'])
    })

    it('throws and records the error on failure', async () => {
      mockInvoke.mockRejectedValue(new Error('delete failed'))

      await expect(useConversationStore.getState().removeParticipant('p-1')).rejects.toThrow(
        'delete failed'
      )

      expect(useConversationStore.getState().error).toContain('delete failed')
    })
  })

  describe('setPendingInput', () => {
    it('stores and clears the queued input', () => {
      useConversationStore.getState().setPendingInput('draft question')
      expect(useConversationStore.getState().pendingInput).toBe('draft question')

      useConversationStore.getState().setPendingInput(null)
      expect(useConversationStore.getState().pendingInput).toBeNull()
    })
  })

  describe('draft conversations', () => {
    const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

    let recentSenders: ReplySender[] = []

    /** Backend for a draft: settings reads return defaults, inserts echo the request */
    function draftMocks() {
      mockInvoke.mockImplementation(((cmd: string, args?: Record<string, unknown>) => {
        const req = args?.req as { id: string; title: string } | undefined
        switch (cmd) {
          case 'get_conversation_settings':
          case 'update_conversation_settings':
            return Promise.resolve(createBackendSettingsResponse(args?.conversationId as string))
          case 'create_conversation':
            return Promise.resolve(createMockConversation(req!.id, req!.title))
          case 'get_conversation':
            return Promise.resolve(createMockConversation(args?.id as string, 'Saved'))
          case 'list_conversation_participants':
            return Promise.resolve([])
          case 'list_recent_reply_senders':
            return Promise.resolve(recentSenders)
          default:
            return Promise.reject(new Error(`unexpected command ${cmd}`))
        }
      }) as never)
    }

    const writes = () =>
      mockInvoke.mock.calls
        .map(([cmd]) => cmd)
        .filter((cmd) => cmd === 'create_conversation' || cmd === 'update_conversation_settings')

    beforeEach(() => {
      useConversationStore.setState({ draftConversation: null })
      useConversationSettingsStore.setState({ drafts: {} })
      recentSenders = []
      draftMocks()
    })

    it('opens a draft in memory without writing to the database', async () => {
      const saved = createMockConversation('conv-saved', 'Saved')
      useModelStore.setState({ models: [createMockModel('model-1', 'GPT')] })
      recentSenders = [replySender('model', 'model-1')]
      useConversationStore.setState({ conversations: [saved] })

      const draft = await useConversationStore.getState().openDraftConversation()

      const state = useConversationStore.getState()
      expect(draft.id).toMatch(UUID_V7)
      expect(draft.title).toBe('')
      expect(state.currentConversation).toEqual(draft)
      expect(state.draftConversation).toEqual(draft)
      expect(state.conversations).toEqual([saved])
      expect(state.selectedModel?.id).toBe('model-1')
      expect(useConversationSettingsStore.getState().drafts[draft.id]).toBe(true)
      expect(writes()).toEqual([])
    })

    it("applies a restored assistant's tools, skills and preset to the draft", async () => {
      const assistant = {
        ...createMockAssistant('assistant-1', 'Helper'),
        tool_ids: ['web_fetch'],
        model_parameter_preset_id: 'preset-1',
      }
      useModelStore.setState({ models: [createMockModel('model-1', 'GPT')] })
      useAssistantStore.setState({ assistants: [assistant] })
      recentSenders = [replySender('assistant', 'assistant-1')]

      const draft = await useConversationStore.getState().openDraftConversation()

      const settings = useConversationSettingsStore.getState().settings[draft.id]
      expect(useConversationStore.getState().selectedAssistant?.id).toBe('assistant-1')
      expect(settings.enabledMcpServerIds).toEqual(['web_fetch'])
      expect(settings.selectedPresetId).toBe('preset-1')
      expect(settings.useProviderDefaults).toBe(false)
      // Still a draft: nothing is written until the first send
      expect(writes()).toEqual([])
    })

    it('keeps the open draft instead of starting another', async () => {
      const { openDraftConversation } = useConversationStore.getState()
      const first = await openDraftConversation()
      const second = await openDraftConversation()

      expect(second.id).toBe(first.id)
    })

    it('keeps draft settings changes in memory', async () => {
      const draft = await useConversationStore.getState().openDraftConversation()

      await useConversationSettingsStore.getState().setPermissionMode(draft.id, 'ask')

      expect(useConversationSettingsStore.getState().settings[draft.id].permissionMode).toBe('ask')
      expect(writes()).toEqual([])
    })

    it('saves the draft with its id and settings, then lists it', async () => {
      const saved = createMockConversation('conv-saved', 'Saved')
      useConversationStore.setState({ conversations: [saved] })
      const draft = await useConversationStore.getState().openDraftConversation()
      await useConversationSettingsStore.getState().setPermissionMode(draft.id, 'ask')

      await useConversationStore.getState().saveDraftConversation(draft.id)

      expect(mockInvoke).toHaveBeenCalledWith('create_conversation', {
        req: { id: draft.id, title: '' },
      })
      expect(mockInvoke).toHaveBeenCalledWith('update_conversation_settings', {
        conversationId: draft.id,
        req: expect.objectContaining({ permission_mode: 'ask' }),
      })
      const state = useConversationStore.getState()
      expect(state.draftConversation).toBeNull()
      expect(state.currentConversation?.id).toBe(draft.id)
      expect(state.conversations.map((c) => c.id)).toEqual([draft.id, 'conv-saved'])
      expect(useConversationSettingsStore.getState().drafts[draft.id]).toBeUndefined()
    })

    it('inserts the draft once when two sends race', async () => {
      const draft = await useConversationStore.getState().openDraftConversation()

      const { saveDraftConversation } = useConversationStore.getState()
      await Promise.all([saveDraftConversation(draft.id), saveDraftConversation(draft.id)])

      expect(writes().filter((cmd) => cmd === 'create_conversation')).toHaveLength(1)
    })

    it('does nothing when saving a conversation that is already saved', async () => {
      await useConversationStore.getState().saveDraftConversation('conv-saved')

      expect(writes()).toEqual([])
    })

    it('keeps the draft and its settings while another conversation is viewed', async () => {
      const draft = await useConversationStore.getState().openDraftConversation()
      await useConversationSettingsStore.getState().setPermissionMode(draft.id, 'ask')

      await useConversationStore.getState().selectConversation('conv-saved')

      expect(useConversationStore.getState().draftConversation?.id).toBe(draft.id)
      expect(useConversationStore.getState().currentConversation?.id).toBe('conv-saved')
      expect(useConversationSettingsStore.getState().settings[draft.id].permissionMode).toBe('ask')
      expect(writes()).toEqual([])
    })

    it('reopens the kept draft with the model picked in it', async () => {
      useModelStore.setState({
        models: [createMockModel('model-1', 'GPT'), createMockModel('model-2', 'Claude')],
      })
      recentSenders = [replySender('model', 'model-1')]
      const draft = await useConversationStore.getState().openDraftConversation()
      expect(useConversationStore.getState().selectedModel?.id).toBe('model-1')
      useConversationStore.getState().setSelectedModel(createMockModel('model-2', 'Claude'))
      useComposerDraftStore.getState().setText(draft.id, 'unsent question')

      await useConversationStore.getState().selectConversation('conv-saved')
      const reopened = await useConversationStore.getState().openDraftConversation()

      expect(reopened.id).toBe(draft.id)
      expect(useConversationStore.getState().currentConversation?.id).toBe(draft.id)
      expect(useConversationStore.getState().selectedModel?.id).toBe('model-2')
      expect(useComposerDraftStore.getState().drafts[draft.id]?.text).toBe('unsent question')
    })

    it('reopens the kept draft with the newest reply sender when nothing was picked', async () => {
      useModelStore.setState({
        models: [createMockModel('model-1', 'GPT'), createMockModel('model-2', 'Claude')],
      })
      recentSenders = [replySender('model', 'model-1')]
      const draft = await useConversationStore.getState().openDraftConversation()

      await useConversationStore.getState().selectConversation('conv-saved')
      // A reply in another conversation came from a different model meanwhile
      recentSenders = [replySender('model', 'model-2'), replySender('model', 'model-1')]
      await useConversationStore.getState().openDraftConversation()

      expect(useConversationStore.getState().currentConversation?.id).toBe(draft.id)
      expect(useConversationStore.getState().selectedModel?.id).toBe('model-2')
    })

    it('follows a send whose reply is not saved yet', async () => {
      useModelStore.setState({
        models: [createMockModel('model-1', 'GPT'), createMockModel('model-2', 'Claude')],
      })
      recentSenders = [replySender('model', 'model-1')]
      noteSentSelection({ kind: 'model', id: 'model-2' })

      await useConversationStore.getState().openDraftConversation()

      expect(useConversationStore.getState().selectedModel?.id).toBe('model-2')
    })

    it('prefers a saved reply that is newer than the last send', async () => {
      useModelStore.setState({
        models: [createMockModel('model-1', 'GPT'), createMockModel('model-2', 'Claude')],
      })
      noteSentSelection({ kind: 'model', id: 'model-2' })
      // e.g. synced from another device after the send
      recentSenders = [
        { ...replySender('model', 'model-1'), last_reply_at: '2999-01-01T00:00:00Z' },
      ]

      await useConversationStore.getState().openDraftConversation()

      expect(useConversationStore.getState().selectedModel?.id).toBe('model-1')
    })

    it('clears the selection when no reply sender is usable', async () => {
      useConversationStore.setState({ selectedModel: createMockModel('model-1', 'GPT') })

      await useConversationStore.getState().openDraftConversation()

      expect(useConversationStore.getState().selectedModel).toBeNull()
    })

    it('ignores selecting the draft itself', async () => {
      const draft = await useConversationStore.getState().openDraftConversation()

      await useConversationStore.getState().selectConversation(draft.id)

      expect(mockInvoke).not.toHaveBeenCalledWith('get_conversation', expect.anything())
      expect(useConversationStore.getState().currentConversation?.id).toBe(draft.id)
    })
  })

  describe('bumpConversation', () => {
    it('moves an inactive conversation to the top and stamps it', async () => {
      const top = createMockConversation('conv-top', 'Top')
      const stale = createMockConversation('conv-stale', 'Stale')
      useConversationStore.setState({ conversations: [top, stale] })
      mockInvoke.mockResolvedValueOnce({ ...stale, last_message: 'newest message' })

      await useConversationStore.getState().bumpConversation('conv-stale')

      const conversations = useConversationStore.getState().conversations
      expect(conversations.map((c) => c.id)).toEqual(['conv-stale', 'conv-top'])
      expect(conversations[0].last_message).toBe('newest message')
      expect(conversations[0].updated_at).not.toBe(stale.updated_at)
    })

    it('leaves the newest conversation in place', async () => {
      const top = createMockConversation('conv-top', 'Top')
      const other = createMockConversation('conv-other', 'Other')
      useConversationStore.setState({ conversations: [top, other] })
      mockInvoke.mockResolvedValueOnce({ ...top, last_message: 'message' })

      await useConversationStore.getState().bumpConversation('conv-top')

      const conversations = useConversationStore.getState().conversations
      expect(conversations.map((c) => c.id)).toEqual(['conv-top', 'conv-other'])
      // The first message is what makes a blank conversation listable
      expect(conversations[0].last_message).toBe('message')
    })

    it('takes the preview from the backend, not the raw Markdown sent', async () => {
      const conv = createMockConversation('conv-md', 'Markets')
      useConversationStore.setState({ conversations: [conv] })
      mockInvoke.mockResolvedValueOnce({ ...conv, last_message: 'Weekly performance' })

      await useConversationStore.getState().bumpConversation('conv-md')

      expect(mockInvoke).toHaveBeenCalledWith('get_conversation', { id: 'conv-md' })
      expect(useConversationStore.getState().conversations[0].last_message).toBe(
        'Weekly performance'
      )
    })

    it('does nothing for an unknown conversation id', async () => {
      const conv = createMockConversation('conv-1', 'Only')
      useConversationStore.setState({ conversations: [conv] })

      await useConversationStore.getState().bumpConversation('missing')

      expect(useConversationStore.getState().conversations).toEqual([conv])
      expect(mockInvoke).not.toHaveBeenCalledWith('get_conversation', expect.anything())
    })
  })
})
