import { describe, it, expect, beforeEach } from 'vitest'
import { getComposerDraft, useComposerDraftStore } from '../composerDraftStore'

describe('useComposerDraftStore', () => {
  beforeEach(() => {
    useComposerDraftStore.setState({ drafts: {} })
  })

  it('keeps a separate draft per conversation', () => {
    const store = useComposerDraftStore.getState()
    store.setText('conv-1', 'first')
    store.setText('conv-2', 'second')
    store.setAttachments('conv-1', [{ id: 'a', type: 'file', name: 'a.md' }])
    store.setSelection('conv-2', { kind: 'model', id: 'model-2' })

    expect(getComposerDraft('conv-1')).toEqual({
      text: 'first',
      attachments: [{ id: 'a', type: 'file', name: 'a.md' }],
      selection: null,
    })
    expect(getComposerDraft('conv-2')).toEqual({
      text: 'second',
      attachments: [],
      selection: { kind: 'model', id: 'model-2' },
    })
  })

  it('accepts updater functions', () => {
    const store = useComposerDraftStore.getState()
    store.setText('conv-1', 'hello')
    store.setText('conv-1', (text) => `${text} world`)

    expect(getComposerDraft('conv-1').text).toBe('hello world')
  })

  it('drops a draft once it is empty again', () => {
    const store = useComposerDraftStore.getState()
    store.setText('conv-1', 'typed')
    store.setText('conv-1', '')

    expect(useComposerDraftStore.getState().drafts).toEqual({})
  })

  it('keeps a draft that only holds a pick', () => {
    const store = useComposerDraftStore.getState()
    store.setSelection('conv-1', { kind: 'assistant', id: 'assistant-1' })
    store.setText('conv-1', 'x')
    store.setText('conv-1', '')

    expect(getComposerDraft('conv-1').selection).toEqual({ kind: 'assistant', id: 'assistant-1' })
  })

  it('leaves the state untouched when nothing changes', () => {
    const store = useComposerDraftStore.getState()
    store.setText('conv-1', 'same')
    const before = useComposerDraftStore.getState().drafts

    store.setText('conv-1', 'same')
    store.setSelection('conv-1', null)

    expect(useComposerDraftStore.getState().drafts).toBe(before)
  })

  it('removes a whole draft', () => {
    const store = useComposerDraftStore.getState()
    store.setText('conv-1', 'typed')
    store.setSelection('conv-1', { kind: 'model', id: 'model-1' })

    store.removeDraft('conv-1')

    expect(getComposerDraft('conv-1')).toEqual({ text: '', attachments: [], selection: null })
  })
})
