import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { logger } from '@/lib/logger'
import { useSidebarHandlers } from '../useSidebarHandlers'
import { useConversationStore } from '@/stores/conversation'
import { useConversationSettingsStore } from '@/stores/conversationSettingsStore'
import { useModelStore } from '@/stores/modelStore'
import { useAssistantStore } from '@/stores/assistantStore'
import { usePromptStore } from '@/stores/promptStore'
import { useSkillStore } from '@/stores/skillStore'
import type { Model as ModelListItem } from '@/components/model-list'
import type { Assistant as AssistantListItem } from '@/components/assistant-list'
import type { Prompt as PromptListItem } from '@/components/prompt-list'
import type { Assistant, Conversation, Model, Prompt, ReplySender } from '@/types'
import { useComposerDraftStore } from '@/stores/composerDraftStore'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}))

vi.mock('sonner', () => ({
  toast: { info: vi.fn(), warning: vi.fn(), error: vi.fn(), success: vi.fn() },
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

const NOW = '2026-01-01T00:00:00Z'

const model: Model = {
  id: 'model-1',
  provider_id: 'provider-1',
  name: 'GPT-4o',
  model_id: 'gpt-4o',
  is_starred: false,
  is_deleted: false,
  created_at: NOW,
  updated_at: NOW,
}

const assistant: Assistant = {
  id: 'assistant-1',
  name: 'Helper',
  system_prompt: 'assistant system prompt',
  model_id: 'model-1',
  tool_ids: ['tool-1'],
  skill_ids: ['skill-1'],
  avatar_type: 'text',
  is_starred: false,
  created_at: NOW,
  updated_at: NOW,
}

const prompt: Prompt = {
  id: 'prompt-1',
  name: 'Summarize',
  content: 'Summarize the following text',
  is_system: false,
  is_starred: false,
  created_at: NOW,
  updated_at: NOW,
}

const conversation: Conversation = {
  id: 'conv-1',
  title: 'Existing chat',
  created_at: NOW,
  updated_at: NOW,
  last_message: 'hello',
}

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const createdConversation: Conversation = {
  id: 'conv-new',
  title: '',
  created_at: NOW,
  updated_at: NOW,
}

const modelItem: ModelListItem = {
  id: 'model-1',
  name: 'GPT-4o',
  modelId: 'gpt-4o',
  providerName: 'OpenAI',
}

const assistantItem: AssistantListItem = { id: 'assistant-1', name: 'Helper' }
const promptItem: PromptListItem = { id: 'prompt-1', name: 'Summarize', content: 'text' }

let createConversation: Mock
let selectConversation: Mock
let updateConversation: Mock
let deleteConversation: Mock
let updateModel: Mock
let deleteModel: Mock
let updateAssistant: Mock
let createAssistant: Mock
let deleteAssistant: Mock
let deletePrompt: Mock
let createPrompt: Mock
let updatePrompt: Mock
let resetToolsAndSkillsToGlobal: Mock
let initSettingsFromAssistant: Mock
let clearInheritedPreset: Mock
let scanSkills: Mock
let startDraft: Mock

function setupStores() {
  createConversation = vi.fn().mockResolvedValue(createdConversation)
  selectConversation = vi.fn().mockResolvedValue(undefined)
  updateConversation = vi.fn().mockResolvedValue(conversation)
  deleteConversation = vi.fn().mockResolvedValue(undefined)
  updateModel = vi.fn().mockResolvedValue(model)
  deleteModel = vi.fn().mockResolvedValue(undefined)
  updateAssistant = vi.fn().mockResolvedValue(assistant)
  createAssistant = vi.fn().mockResolvedValue({ ...assistant, id: 'assistant-copy' })
  deleteAssistant = vi.fn().mockResolvedValue(undefined)
  deletePrompt = vi.fn().mockResolvedValue(undefined)
  createPrompt = vi.fn().mockResolvedValue({ ...prompt, id: 'prompt-copy' })
  updatePrompt = vi.fn().mockResolvedValue(prompt)
  resetToolsAndSkillsToGlobal = vi.fn().mockResolvedValue(undefined)
  initSettingsFromAssistant = vi.fn().mockResolvedValue(undefined)
  clearInheritedPreset = vi.fn().mockResolvedValue(undefined)
  scanSkills = vi.fn().mockResolvedValue(undefined)
  startDraft = vi.fn().mockResolvedValue(undefined)

  useConversationStore.setState({
    conversations: [],
    currentConversation: null,
    draftConversation: null,
    currentParticipants: [],
    selectedModel: null,
    selectedAssistant: null,
    isFirstConversationSinceStartup: true,
    isLoading: false,
    error: null,
    pendingInput: null,
    createConversation,
    selectConversation,
    updateConversation,
    deleteConversation,
  })
  useModelStore.setState({
    models: [model],
    providers: [
      {
        id: 'provider-1',
        name: 'OpenAI',
        provider_type: 'openai',
        is_enabled: true,
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-01T00:00:00Z',
      },
    ],
    isLoading: false,
    error: null,
    updateModel,
    deleteModel,
  })
  useAssistantStore.setState({
    assistants: [assistant],
    currentAssistant: null,
    lastCreatedModelId: null,
    isLoading: false,
    error: null,
    updateAssistant,
    createAssistant,
    deleteAssistant,
  })
  usePromptStore.setState({
    prompts: [prompt],
    isLoading: false,
    error: null,
    deletePrompt,
    createPrompt,
    updatePrompt,
  })
  useConversationSettingsStore.setState({
    resetToolsAndSkillsToGlobal,
    initSettingsFromAssistant,
    clearInheritedPreset,
    startDraft,
    removeSettings: vi.fn(),
  })
  useSkillStore.setState({ scanSkills })
}

// What wrote the most recent replies, for the default of a new draft
let recentSenders: ReplySender[] = []

// Answers backend commands; failing makes every command reject
function mockBackend(failing = false) {
  if (failing) {
    vi.mocked(invoke).mockRejectedValue(new Error('boom'))
    return
  }
  vi.mocked(invoke).mockImplementation((async (cmd: string) => {
    if (cmd === 'generate_conversation_title_manually') return 'Generated Title'
    if (cmd === 'list_recent_reply_senders') return recentSenders
    return undefined
  }) as typeof invoke)
}

describe('useSidebarHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(invoke).mockReset()
    useComposerDraftStore.setState({ drafts: {} })
    recentSenders = []
    setupStores()
    mockBackend()
  })

  describe('handleModelClick', () => {
    it('logs and does nothing when the model is unknown to the store', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleModelClick({ ...modelItem, id: 'missing-model' })
      })

      expect(logger.error).toHaveBeenCalledWith('Model not found:', 'missing-model')
      expect(startDraft).not.toHaveBeenCalled()
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('opens an unsaved draft conversation with the model', async () => {
      useConversationStore.setState({ conversations: [conversation] })
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleModelClick(modelItem)
      })

      const state = useConversationStore.getState()
      expect(state.currentConversation?.id).toMatch(UUID_V7)
      expect(state.draftConversation).toBe(state.currentConversation)
      expect(state.conversations).toEqual([conversation])
      expect(startDraft).toHaveBeenCalledWith(state.currentConversation?.id)
      expect(createConversation).not.toHaveBeenCalled()
      expect(selectConversation).not.toHaveBeenCalled()
      expect(state.selectedModel?.id).toBe('model-1')
      expect(state.selectedAssistant).toBeNull()
      expect(resetToolsAndSkillsToGlobal).not.toHaveBeenCalled()
      expect(clearInheritedPreset).not.toHaveBeenCalled()
    })

    it('reuses the open draft', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleModelClick(modelItem)
      })
      const draftId = useConversationStore.getState().currentConversation?.id
      await act(async () => {
        await result.current.handleModelClick(modelItem)
      })

      expect(useConversationStore.getState().currentConversation?.id).toBe(draftId)
      expect(startDraft).toHaveBeenCalledTimes(1)
    })

    it('resets tools and skills when switching away from an assistant', async () => {
      // The new draft starts on the assistant that wrote the latest reply
      recentSenders = [
        {
          sender_type: 'assistant',
          sender_id: 'assistant-1',
          last_reply_at: '2024-01-01T00:00:00Z',
        },
      ]
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleModelClick(modelItem)
      })

      const state = useConversationStore.getState()
      expect(resetToolsAndSkillsToGlobal).toHaveBeenCalledWith(state.currentConversation?.id)
      expect(clearInheritedPreset).toHaveBeenCalledWith(
        state.currentConversation?.id,
        expect.objectContaining({ id: 'assistant-1' })
      )
      expect(state.selectedModel?.id).toBe('model-1')
      expect(state.selectedAssistant).toBeNull()
    })

    it('toasts when selecting the model fails', async () => {
      startDraft.mockRejectedValue(new Error('boom'))
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleModelClick(modelItem)
      })

      expect(toast.error).toHaveBeenCalledWith('failedToSelectModel', { description: 'boom' })
      expect(logger.error).toHaveBeenCalledWith('Failed to handle model click:', expect.any(Error))
    })
  })

  describe('handleAssistantClick', () => {
    it('logs and does nothing when the assistant is unknown to the store', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleAssistantClick({ id: 'missing', name: 'Ghost' })
      })

      expect(logger.error).toHaveBeenCalledWith('Assistant not found:', 'missing')
      expect(startDraft).not.toHaveBeenCalled()
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('selects the assistant on a draft and seeds settings from its tools and skills', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleAssistantClick(assistantItem)
      })

      const state = useConversationStore.getState()
      expect(state.draftConversation?.id).toMatch(UUID_V7)
      expect(initSettingsFromAssistant).toHaveBeenCalledWith(
        state.draftConversation?.id,
        expect.objectContaining({ tool_ids: ['tool-1'], skill_ids: ['skill-1'] })
      )
      expect(createConversation).not.toHaveBeenCalled()
      expect(state.selectedAssistant?.id).toBe('assistant-1')
      expect(state.selectedModel).toBeNull()
    })

    it('toasts when selecting the assistant fails', async () => {
      startDraft.mockRejectedValue(new Error('boom'))
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleAssistantClick(assistantItem)
      })

      expect(toast.error).toHaveBeenCalledWith('failedToSelectAssistant', { description: 'boom' })
      expect(useConversationStore.getState().selectedAssistant).toBeNull()
    })
  })

  describe('handleModelStarToggle', () => {
    it('flips the starred flag through updateModel', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleModelStarToggle(modelItem)
      })

      expect(updateModel).toHaveBeenCalledWith('model-1', {
        name: 'GPT-4o',
        provider_id: 'provider-1',
        model_id: 'gpt-4o',
        description: undefined,
        is_starred: true,
      })
      expect(logger.error).not.toHaveBeenCalled()
    })

    it('unstars an already starred model', async () => {
      useModelStore.setState({ models: [{ ...model, is_starred: true }] })
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleModelStarToggle(modelItem)
      })

      expect(updateModel).toHaveBeenCalledWith(
        'model-1',
        expect.objectContaining({ is_starred: false })
      )
    })

    it('ignores unknown models and logs star failures without toasting', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleModelStarToggle({ ...modelItem, id: 'missing-model' })
      })

      expect(updateModel).not.toHaveBeenCalled()
      expect(logger.error).not.toHaveBeenCalled()

      updateModel.mockRejectedValue(new Error('db locked'))
      await act(async () => {
        await result.current.handleModelStarToggle(modelItem)
      })

      expect(logger.error).toHaveBeenCalledWith('Failed to toggle star:', expect.any(Error))
      expect(toast.error).not.toHaveBeenCalled()
    })
  })

  describe('handleAssistantStarToggle', () => {
    it('flips the starred flag through updateAssistant', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleAssistantStarToggle(assistantItem)
      })

      expect(updateAssistant).toHaveBeenCalledWith('assistant-1', {
        name: 'Helper',
        role: undefined,
        description: undefined,
        system_prompt: 'assistant system prompt',
        user_prompt: undefined,
        model_id: 'model-1',
        model_parameter_preset_id: undefined,
        avatar_type: 'text',
        avatar_bg: undefined,
        avatar_text: undefined,
        avatar_image_path: undefined,
        avatar_image_url: undefined,
        group_name: undefined,
        is_starred: true,
      })
    })

    it('keeps every other assistant field when toggling the star', async () => {
      const detailed: Assistant = {
        ...assistant,
        role: 'Chef',
        description: 'Cooks things',
        user_prompt: 'Hello',
        model_parameter_preset_id: 'preset-1',
        avatar_type: 'image',
        avatar_image_url: 'https://example.com/a.png',
        group_name: 'Kitchen',
      }
      useAssistantStore.setState({ assistants: [detailed] })
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleAssistantStarToggle(assistantItem)
      })

      expect(updateAssistant).toHaveBeenCalledWith(
        'assistant-1',
        expect.objectContaining({
          role: 'Chef',
          description: 'Cooks things',
          user_prompt: 'Hello',
          model_parameter_preset_id: 'preset-1',
          avatar_type: 'image',
          avatar_image_url: 'https://example.com/a.png',
          group_name: 'Kitchen',
          is_starred: true,
        })
      )
    })

    it('does nothing for unknown assistants and logs failures silently', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleAssistantStarToggle({ id: 'missing', name: 'Ghost' })
      })

      expect(updateAssistant).not.toHaveBeenCalled()

      updateAssistant.mockRejectedValue(new Error('db locked'))
      await act(async () => {
        await result.current.handleAssistantStarToggle(assistantItem)
      })

      expect(logger.error).toHaveBeenCalledWith('Failed to toggle star:', expect.any(Error))
      expect(toast.error).not.toHaveBeenCalled()
    })
  })

  describe('handleAssistantGroupRename', () => {
    const kitchenA: Assistant = { ...assistant, id: 'a-1', group_name: 'Kitchen' }
    const kitchenB: Assistant = { ...assistant, id: 'a-2', group_name: 'Kitchen' }
    const other: Assistant = { ...assistant, id: 'a-3', group_name: 'Office' }
    const kitchenGroup = { id: 'group:Kitchen', name: 'Kitchen', assistants: [] }

    beforeEach(() => {
      useAssistantStore.setState({ assistants: [kitchenA, kitchenB, other] })
    })

    it('moves every member of the group to the new name', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      let ok = false
      await act(async () => {
        ok = await result.current.handleAssistantGroupRename(kitchenGroup, '  Pantry  ')
      })

      expect(ok).toBe(true)
      expect(updateAssistant).toHaveBeenCalledTimes(2)
      expect(updateAssistant).toHaveBeenCalledWith(
        'a-1',
        expect.objectContaining({ group_name: 'Pantry' })
      )
      expect(updateAssistant).toHaveBeenCalledWith(
        'a-2',
        expect.objectContaining({ group_name: 'Pantry' })
      )
      // Tool and skill links are left out so the backend keeps them
      expect(updateAssistant.mock.calls[0][1]).not.toHaveProperty('tool_ids')
      expect(updateAssistant.mock.calls[0][1]).not.toHaveProperty('skill_ids')
    })

    it('ungroups members when the new name is empty', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleAssistantGroupRename(kitchenGroup, '')
      })

      expect(updateAssistant).toHaveBeenCalledWith(
        'a-1',
        expect.objectContaining({ group_name: undefined })
      )
      expect(updateAssistant).not.toHaveBeenCalledWith('a-3', expect.anything())
    })

    it('toasts and reports failure when an update fails', async () => {
      updateAssistant.mockRejectedValue(new Error('db locked'))
      const { result } = renderHook(() => useSidebarHandlers())

      let ok = true
      await act(async () => {
        ok = await result.current.handleAssistantGroupRename(kitchenGroup, 'Pantry')
      })

      expect(ok).toBe(false)
      expect(toast.error).toHaveBeenCalledWith('failedToRenameAssistantGroup', {
        description: 'db locked',
      })
    })
  })

  describe('handleAssistantDuplicate', () => {
    it('creates an unstarred copy that keeps tools and skills', async () => {
      useAssistantStore.setState({
        assistants: [{ ...assistant, is_starred: true, role: 'Chef', group_name: 'Kitchen' }],
      })
      const { result } = renderHook(() => useSidebarHandlers())

      let copy: Assistant | null = null
      await act(async () => {
        copy = await result.current.handleAssistantDuplicate(assistantItem, 'Helper (Copy)')
      })

      expect(copy).toEqual(expect.objectContaining({ id: 'assistant-copy' }))
      expect(createAssistant).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Helper (Copy)',
          role: 'Chef',
          group_name: 'Kitchen',
          is_starred: false,
          tool_ids: ['tool-1'],
          skill_ids: ['skill-1'],
        })
      )
    })

    it('returns null for unknown assistants and toasts on failure', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      let copy: Assistant | null = assistant
      await act(async () => {
        copy = await result.current.handleAssistantDuplicate({ id: 'missing', name: 'x' }, 'x')
      })
      expect(copy).toBeNull()
      expect(createAssistant).not.toHaveBeenCalled()

      createAssistant.mockRejectedValue(new Error('disk full'))
      await act(async () => {
        copy = await result.current.handleAssistantDuplicate(assistantItem, 'Copy')
      })
      expect(copy).toBeNull()
      expect(toast.error).toHaveBeenCalledWith('failedToDuplicateAssistant', {
        description: 'disk full',
      })
    })
  })

  describe('prompt actions', () => {
    const systemPrompt: Prompt = {
      ...prompt,
      id: 'prompt-sys',
      name: 'Reviewer',
      content: 'You review code.',
      is_system: true,
      category: 'Dev',
    }
    const draft: Conversation = { ...conversation, id: 'draft-1', title: '' }
    let openDraftConversation: Mock
    let setSystemPrompt: Mock

    const realOpenDraftConversation = useConversationStore.getState().openDraftConversation
    const realSetSystemPrompt = useConversationSettingsStore.getState().setSystemPrompt

    afterEach(() => {
      // Restore the real actions so later tests are unaffected
      useConversationStore.setState({ openDraftConversation: realOpenDraftConversation })
      useConversationSettingsStore.setState({ setSystemPrompt: realSetSystemPrompt })
    })

    beforeEach(() => {
      openDraftConversation = vi.fn().mockResolvedValue(draft)
      setSystemPrompt = vi.fn().mockResolvedValue(undefined)
      useConversationStore.setState({ openDraftConversation })
      useConversationSettingsStore.setState({ setSystemPrompt })
      usePromptStore.setState({ prompts: [prompt, systemPrompt] })
    })

    it('starts a draft with a system prompt selected', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handlePromptUse({ id: 'prompt-sys', name: 'Reviewer', content: '' })
      })

      expect(openDraftConversation).toHaveBeenCalled()
      expect(setSystemPrompt).toHaveBeenCalledWith('draft-1', 'existing', 'prompt-sys')
      expect(useConversationStore.getState().pendingInput).toBeNull()
    })

    it('prefills a new draft with a user prompt', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handlePromptUse(promptItem)
      })

      expect(useConversationStore.getState().pendingInput).toBe('Summarize the following text')
      expect(openDraftConversation).toHaveBeenCalled()
      expect(setSystemPrompt).not.toHaveBeenCalled()
    })

    it('toasts when using a prompt fails', async () => {
      openDraftConversation.mockRejectedValue(new Error('no model'))
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handlePromptUse({ id: 'prompt-sys', name: 'Reviewer', content: '' })
      })

      expect(toast.error).toHaveBeenCalledWith('failedToUsePrompt', { description: 'no model' })
    })

    it('inserts into the current chat without opening a draft', async () => {
      useConversationStore.setState({ currentConversation: conversation })
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handlePromptInsert(promptItem)
      })

      expect(useConversationStore.getState().pendingInput).toBe('Summarize the following text')
      expect(openDraftConversation).not.toHaveBeenCalled()
    })

    it('opens a draft for insert when no chat is open', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handlePromptInsert(promptItem)
      })

      expect(openDraftConversation).toHaveBeenCalled()
    })

    it('duplicates a prompt with every field', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      let copy: Prompt | null = null
      await act(async () => {
        copy = await result.current.handlePromptDuplicate(
          { id: 'prompt-sys', name: 'Reviewer', content: '' },
          'Reviewer (Copy)'
        )
      })

      expect(copy).toEqual(expect.objectContaining({ id: 'prompt-copy' }))
      expect(createPrompt).toHaveBeenCalledWith({
        name: 'Reviewer (Copy)',
        content: 'You review code.',
        description: undefined,
        category: 'Dev',
        is_system: true,
      })
    })

    it('renames a category on every member and can clear it', async () => {
      const second: Prompt = { ...systemPrompt, id: 'prompt-sys-2' }
      usePromptStore.setState({ prompts: [prompt, systemPrompt, second] })
      const group = { id: 'category:Dev', name: 'Dev', prompts: [] }
      const { result } = renderHook(() => useSidebarHandlers())

      let ok = false
      await act(async () => {
        ok = await result.current.handlePromptCategoryRename(group, ' Code ')
      })
      expect(ok).toBe(true)
      expect(updatePrompt).toHaveBeenCalledTimes(2)
      expect(updatePrompt).toHaveBeenCalledWith(
        'prompt-sys',
        expect.objectContaining({ category: 'Code', content: 'You review code.', is_system: true })
      )

      updatePrompt.mockClear()
      await act(async () => {
        await result.current.handlePromptCategoryRename(group, '')
      })
      expect(updatePrompt).toHaveBeenCalledWith(
        'prompt-sys-2',
        expect.objectContaining({ category: undefined })
      )
      expect(updatePrompt).not.toHaveBeenCalledWith('prompt-1', expect.anything())
    })

    it('toasts when a category rename fails', async () => {
      updatePrompt.mockRejectedValue(new Error('locked'))
      const { result } = renderHook(() => useSidebarHandlers())

      let ok = true
      await act(async () => {
        ok = await result.current.handlePromptCategoryRename(
          { id: 'category:Dev', name: 'Dev', prompts: [] },
          'Code'
        )
      })

      expect(ok).toBe(false)
      expect(toast.error).toHaveBeenCalledWith('failedToRenamePromptCategory', {
        description: 'locked',
      })
    })
  })

  describe('handleModelDelete', () => {
    it('deletes a known model', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleModelDelete(modelItem)
      })

      expect(deleteModel).toHaveBeenCalledWith('model-1')
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('logs and stops for unknown models', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleModelDelete({ ...modelItem, id: 'missing-model' })
      })

      expect(logger.error).toHaveBeenCalledWith('Model not found:', 'missing-model')
      expect(deleteModel).not.toHaveBeenCalled()
    })

    it('toasts when the delete fails', async () => {
      deleteModel.mockRejectedValue(new Error('denied'))
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleModelDelete(modelItem)
      })

      expect(toast.error).toHaveBeenCalledWith('failedToDeleteModel', { description: 'denied' })
    })
  })

  describe('handleAssistantDelete', () => {
    it('deletes a known assistant', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleAssistantDelete(assistantItem)
      })

      expect(deleteAssistant).toHaveBeenCalledWith('assistant-1')
    })

    it('logs and stops for unknown assistants', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleAssistantDelete({ id: 'missing', name: 'Ghost' })
      })

      expect(logger.error).toHaveBeenCalledWith('Assistant not found:', 'missing')
      expect(deleteAssistant).not.toHaveBeenCalled()
    })

    it('toasts when the delete fails', async () => {
      deleteAssistant.mockRejectedValue(new Error('denied'))
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleAssistantDelete(assistantItem)
      })

      expect(toast.error).toHaveBeenCalledWith('failedToDeleteAssistant', { description: 'denied' })
    })
  })

  describe('handlePromptDelete', () => {
    it('deletes a known prompt', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handlePromptDelete(promptItem)
      })

      expect(deletePrompt).toHaveBeenCalledWith('prompt-1')
    })

    it('logs and stops for unknown prompts', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handlePromptDelete({ id: 'missing', name: 'Ghost', content: 'x' })
      })

      expect(logger.error).toHaveBeenCalledWith('Prompt not found:', 'missing')
      expect(deletePrompt).not.toHaveBeenCalled()
    })

    it('toasts when the delete fails', async () => {
      deletePrompt.mockRejectedValue(new Error('denied'))
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handlePromptDelete(promptItem)
      })

      expect(toast.error).toHaveBeenCalledWith('failedToDeletePrompt', { description: 'denied' })
    })
  })

  describe('handleConversationClick', () => {
    it('selects the conversation', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleConversationClick('conv-1')
      })

      expect(selectConversation).toHaveBeenCalledWith('conv-1')
    })

    it('logs failures without toasting', async () => {
      selectConversation.mockRejectedValue(new Error('gone'))
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleConversationClick('conv-1')
      })

      expect(logger.error).toHaveBeenCalledWith('Failed to select conversation:', expect.any(Error))
      expect(toast.error).not.toHaveBeenCalled()
    })
  })

  describe('handleNewConversation', () => {
    it('rescans skills and opens an unsaved draft', async () => {
      useConversationStore.setState({ conversations: [conversation] })
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleNewConversation()
      })

      const state = useConversationStore.getState()
      expect(scanSkills).toHaveBeenCalledTimes(1)
      expect(state.currentConversation?.id).toMatch(UUID_V7)
      expect(state.conversations).toEqual([conversation])
      expect(createConversation).not.toHaveBeenCalled()
      // Only the default model is looked up; nothing is written
      expect(vi.mocked(invoke).mock.calls.map(([cmd]) => cmd)).toEqual([
        'list_recent_reply_senders',
      ])
    })

    it('stays on the draft that is already open', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleNewConversation()
      })
      const draftId = useConversationStore.getState().currentConversation?.id
      await act(async () => {
        await result.current.handleNewConversation()
      })

      expect(useConversationStore.getState().currentConversation?.id).toBe(draftId)
    })

    it('toasts when opening the draft fails', async () => {
      startDraft.mockRejectedValue(new Error('boom'))
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleNewConversation()
      })

      expect(toast.error).toHaveBeenCalledWith('failedToCreateConversation', {
        description: 'boom',
      })
    })
  })

  describe('handleGenerateTitle', () => {
    it('generates a title and persists it on the conversation', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleGenerateTitle('conv-1')
      })

      expect(invoke).toHaveBeenCalledWith('generate_conversation_title_manually', {
        conversationId: 'conv-1',
      })
      expect(updateConversation).toHaveBeenCalledWith('conv-1', 'Generated Title')
    })

    it('toasts when generation fails', async () => {
      mockBackend(true)
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleGenerateTitle('conv-1')
      })

      expect(updateConversation).not.toHaveBeenCalled()
      expect(toast.error).toHaveBeenCalledWith('failedToGenerateTitle', { description: 'boom' })
    })
  })

  describe('handleEditTitle', () => {
    it('persists the new title', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleEditTitle('conv-1', 'Renamed')
      })

      expect(updateConversation).toHaveBeenCalledWith('conv-1', 'Renamed')
    })

    it('logs failures without toasting', async () => {
      updateConversation.mockRejectedValue(new Error('readonly'))
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleEditTitle('conv-1', 'Renamed')
      })

      expect(logger.error).toHaveBeenCalledWith('Failed to update title:', expect.any(Error))
      expect(toast.error).not.toHaveBeenCalled()
    })
  })

  describe('handleDeleteConversation', () => {
    it('deletes the conversation', async () => {
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleDeleteConversation('conv-1')
      })

      expect(deleteConversation).toHaveBeenCalledWith('conv-1')
    })

    it('logs failures without toasting', async () => {
      deleteConversation.mockRejectedValue(new Error('denied'))
      const { result } = renderHook(() => useSidebarHandlers())

      await act(async () => {
        await result.current.handleDeleteConversation('conv-1')
      })

      expect(logger.error).toHaveBeenCalledWith('Failed to delete conversation:', expect.any(Error))
      expect(toast.error).not.toHaveBeenCalled()
    })
  })
})
