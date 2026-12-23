import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import i18n from '@/lib/i18n'
import { StarterSuggestions, WelcomeState } from '../WelcomeState'
import { useConversationStore } from '@/stores/conversation'
import { useComposerDraftStore } from '@/stores/composerDraftStore'
import { useModelStore } from '@/stores/modelStore'
import { useProviderSettingsStore } from '@/stores/providerSettingsStore'
import type { Model } from '@/types'

void i18n

const model = (overrides: Partial<Model> = {}): Model => ({
  id: 'm1',
  name: 'Model',
  provider_id: 'p1',
  model_id: 'model',
  is_starred: false,
  is_deleted: false,
  created_at: '',
  updated_at: '',
  ...overrides,
})

describe('WelcomeState', () => {
  beforeEach(() => {
    useConversationStore.setState({ pendingInput: null })
    useModelStore.setState({ models: [] })
    useProviderSettingsStore.setState({ open: false })
    useComposerDraftStore.setState({ drafts: {} })
  })

  it('shows only the greeting when the composer can send', () => {
    render(<WelcomeState canChat />)

    expect(screen.getByText('What can I help with?')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('offers to connect a model when none is configured', () => {
    render(<WelcomeState canChat={false} />)

    fireEvent.click(screen.getByRole('button', { name: /Connect a model/ }))

    expect(useProviderSettingsStore.getState().open).toBe(true)
  })

  it('asks to pick a model when models exist but none is selected', () => {
    useModelStore.setState({ models: [model()] })
    render(<WelcomeState canChat={false} />)

    expect(screen.getByText('Choose a model to start')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Connect a model/ })).not.toBeInTheDocument()
  })

  it('ignores deleted models when deciding what to show', () => {
    useModelStore.setState({ models: [model({ is_deleted: true })] })
    render(<WelcomeState canChat={false} />)

    expect(screen.getByText('Connect an AI model to start')).toBeInTheDocument()
  })
})

describe('StarterSuggestions', () => {
  beforeEach(() => {
    useConversationStore.setState({ pendingInput: null })
    useComposerDraftStore.setState({ drafts: {} })
  })

  it('offers every desktop starter', () => {
    render(<StarterSuggestions draftKey="c1" />)

    const ids = screen.getAllByRole('button').map((b) => b.getAttribute('data-starter'))
    expect(ids).toEqual(['news', 'markets', 'onThisDay', 'checkup', 'tips'])
  })

  it('prefills the composer from a starter instead of sending', () => {
    render(<StarterSuggestions draftKey="c1" />)

    fireEvent.click(screen.getByText('On this day quiz'))

    expect(useConversationStore.getState().pendingInput).toMatch(
      /^Look up what happened on this day in history/
    )
  })

  it('steps aside while the draft holds text', () => {
    useComposerDraftStore.getState().setText('c1', 'my own question')
    render(<StarterSuggestions draftKey="c1" />)

    const group = screen.getByRole('group', { hidden: true })
    expect(group).toHaveAttribute('data-hidden', 'true')
    expect(screen.getByText("Today's news").closest('button')).toHaveAttribute('tabindex', '-1')
  })

  it('reads the draft of its own conversation only', () => {
    useComposerDraftStore.getState().setText('other', 'draft elsewhere')
    render(<StarterSuggestions draftKey="c1" />)

    expect(screen.getByRole('group')).toHaveAttribute('data-hidden', 'false')
  })
})
