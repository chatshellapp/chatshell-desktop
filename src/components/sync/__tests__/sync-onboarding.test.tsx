import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import i18n from '@/lib/i18n'
import { useOnboardingStore } from '@/stores/onboardingStore'
import { useSyncSetupStore, type SyncSetupStateInfo } from '@/stores/syncSetupStore'
import { useModelStore } from '@/stores/modelStore'
import type { Model, Provider } from '@/types'
import { SyncOnboardingDialog } from '@/components/sync/sync-onboarding-dialog'
import { OnboardingDialog } from '@/components/onboarding-dialog'

const mockedInvoke = vi.mocked(invoke)

function syncInfo(overrides: Partial<SyncSetupStateInfo> = {}): SyncSetupStateInfo {
  return {
    enabled: false,
    onboarded: false,
    needs_onboarding: true,
    needs_passphrase: false,
    provider: 'icloud',
    sync_folder: null,
    container_available: true,
    group_exists: false,
    engine_active: false,
    last_pass_error: null,
    icloud_transfer_issue: null,
    ...overrides,
  }
}

function makeModel(overrides: Partial<Model> = {}): Model {
  return {
    id: 'model-1',
    name: 'Llama 3',
    provider_id: 'provider-1',
    model_id: 'llama3',
    is_starred: false,
    is_deleted: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function makeProvider(overrides: Partial<Provider> = {}): Provider {
  return {
    id: 'provider-1',
    name: 'OpenAI',
    provider_type: 'openai',
    is_enabled: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function mockInvokeByCommand(results: Record<string, unknown>) {
  mockedInvoke.mockImplementation(((
    cmd: string
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) =>
    cmd in results
      ? results[cmd]
      : Promise.reject(new Error(`unexpected command ${cmd}`))) as never)
}

/** Both surfaces mounted exactly as ChatPage mounts them. */
function renderDialogs() {
  return render(
    <>
      <OnboardingDialog />
      <SyncOnboardingDialog />
    </>
  )
}

describe('onboarding flow: provider stage -> embedded sync step', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en')
  })

  beforeEach(() => {
    mockedInvoke.mockReset()
    useSyncSetupStore.setState({ info: null, lockedEvent: false })
    useModelStore.setState({ models: [], providers: [] })
    useOnboardingStore.setState({
      step: 'checking',
      isDialogOpen: false,
      flowOwnsSyncOffer: false,
    })
  })

  it('goes straight to the sync card for explicitly configured providers', async () => {
    mockInvokeByCommand({ get_setting: null, set_setting: undefined })
    // The provider choice was already made (e.g. a cloud provider
    // configured before) — the provider stage is satisfied.
    useModelStore.setState({ models: [makeModel()], providers: [makeProvider()] })
    useSyncSetupStore.setState({ info: syncInfo() })
    useOnboardingStore.setState({ isDialogOpen: true, flowOwnsSyncOffer: true })

    renderDialogs()

    expect(await screen.findByText('Sync your chats across devices')).toBeInTheDocument()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(useOnboardingStore.getState().step).toBe('sync')
    expect(mockedInvoke).toHaveBeenCalledWith('set_setting', {
      key: 'onboarding_complete',
      value: 'true',
    })
  })

  it('names every local server that contributed models, Ollama first', async () => {
    mockInvokeByCommand({ get_setting: null, set_setting: undefined })
    useModelStore.setState({
      models: [
        makeModel({ id: 'm1', name: 'Qwen 3', provider_id: 'provider-lmstudio' }),
        makeModel({ id: 'm2', name: 'Gemma 3', provider_id: 'provider-lmstudio' }),
        makeModel({ id: 'm3', name: 'Llama 3', provider_id: 'provider-ollama' }),
      ],
      // Fresh-install creation order: the seed adds LM Studio and llama.cpp
      // before Ollama. Ollama's row is always seeded, so it is named only
      // with models; llama.cpp has none here.
      providers: [
        makeProvider({ id: 'provider-lmstudio', provider_type: 'lmstudio', name: 'LM Studio' }),
        makeProvider({ id: 'provider-llamacpp', provider_type: 'llamacpp', name: 'llama.cpp' }),
        makeProvider({ id: 'provider-ollama', provider_type: 'ollama', name: 'Ollama' }),
      ],
    })
    useSyncSetupStore.setState({ info: syncInfo() })
    useOnboardingStore.setState({ isDialogOpen: true, flowOwnsSyncOffer: true })

    renderDialogs()

    expect(await screen.findByText('Local models are ready')).toBeInTheDocument()
    expect(
      // The matcher folds the no-break space that keeps "LM Studio" on one
      // line into a plain space; the text itself keeps it.
      screen.getByText(/Found 3 models in Ollama and LM Studio on this computer/).textContent
    ).toContain('LM\u00a0Studio')
    // One logo per server with models; llama.cpp has none, so no logo.
    const logos = within(screen.getByTestId('local-provider-logos')).getAllByRole('img')
    expect(logos.map((img) => img.getAttribute('alt'))).toEqual(['Ollama', 'LM Studio'])
    expect(useOnboardingStore.getState().step).toBe('local-ready')
  })

  it('checks again on request and shows a server started after launch', async () => {
    const lmstudio = makeProvider({
      id: 'provider-lmstudio',
      provider_type: 'lmstudio',
      name: 'LM Studio',
    })
    mockInvokeByCommand({
      get_setting: null,
      set_setting: undefined,
      detect_local_model_servers: undefined,
      list_all_models: [makeModel({ id: 'm1', provider_id: 'provider-lmstudio' })],
      list_providers: [lmstudio],
    })
    useSyncSetupStore.setState({ info: syncInfo() })
    useOnboardingStore.setState({ isDialogOpen: true, flowOwnsSyncOffer: true })

    renderDialogs()

    fireEvent.click(await screen.findByRole('button', { name: /check again/i }))
    expect(await screen.findByText('Local models are ready')).toBeInTheDocument()
    expect(mockedInvoke).toHaveBeenCalledWith('detect_local_model_servers')
    expect(screen.getByText(/Found 1 model in LM Studio/)).toBeInTheDocument()
  })

  it('says so when checking again still finds nothing', async () => {
    mockInvokeByCommand({
      get_setting: null,
      set_setting: undefined,
      detect_local_model_servers: undefined,
      list_all_models: [],
      list_providers: [],
    })
    useSyncSetupStore.setState({ info: syncInfo() })
    useOnboardingStore.setState({ isDialogOpen: true, flowOwnsSyncOffer: true })

    renderDialogs()

    fireEvent.click(await screen.findByRole('button', { name: /check again/i }))
    expect(await screen.findByRole('status')).toHaveTextContent(/No local models found/)
    expect(useOnboardingStore.getState().step).toBe('no-provider')
  })

  it('shows the local-ready step for auto-imported Ollama models, then continues to sync', async () => {
    mockInvokeByCommand({ get_setting: null, set_setting: undefined })
    const ollama = makeProvider({ id: 'provider-ollama', provider_type: 'ollama', name: 'Ollama' })
    useModelStore.setState({
      models: [
        makeModel({ id: 'm1', name: 'Llama 3', provider_id: 'provider-ollama' }),
        makeModel({ id: 'm2', name: 'Qwen 3', provider_id: 'provider-ollama' }),
      ],
      providers: [ollama],
    })
    useSyncSetupStore.setState({ info: syncInfo() })
    useOnboardingStore.setState({ isDialogOpen: true, flowOwnsSyncOffer: true })

    renderDialogs()

    // Detected + auto-imported: acknowledge, but keep the provider stage
    // visible ("Connect another service") instead of silently skipping it.
    expect(await screen.findByText('Local models are ready')).toBeInTheDocument()
    expect(screen.getByText(/Found 2 models in Ollama on this computer/)).toBeInTheDocument()
    expect(
      within(screen.getByTestId('local-provider-logos')).getByRole('img', { name: 'Ollama' })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /connect another service/i })).toBeInTheDocument()
    expect(useOnboardingStore.getState().step).toBe('local-ready')
    expect(screen.queryByText('Sync your chats across devices')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByText('Sync your chats across devices')).toBeInTheDocument()
    expect(useOnboardingStore.getState().step).toBe('sync')
    expect(mockedInvoke).toHaveBeenCalledWith('set_setting', {
      key: 'onboarding_complete',
      value: 'true',
    })
  })

  it('stops at the provider step when no model is usable', async () => {
    mockInvokeByCommand({ get_setting: null })
    useOnboardingStore.setState({ isDialogOpen: true, flowOwnsSyncOffer: true })

    renderDialogs()

    expect(await screen.findByText('Connect an AI model to get started')).toBeInTheDocument()
    expect(useOnboardingStore.getState().step).toBe('no-provider')
    expect(screen.queryByText('Sync your chats across devices')).toBeNull()
  })

  it('finishes without the sync step when the backend does not want the offer', async () => {
    mockInvokeByCommand({ get_setting: null, set_setting: undefined })
    useModelStore.setState({ models: [makeModel()] })
    useSyncSetupStore.setState({
      info: syncInfo({ onboarded: true, needs_onboarding: false }),
    })
    useOnboardingStore.setState({ isDialogOpen: true, flowOwnsSyncOffer: true })

    renderDialogs()

    await waitFor(() => expect(useOnboardingStore.getState().isDialogOpen).toBe(false))
    expect(useOnboardingStore.getState().step).toBe('complete')
    expect(mockedInvoke).toHaveBeenCalledWith('set_setting', {
      key: 'onboarding_complete',
      value: 'true',
    })
  })
})

describe('sync onboarding embedded in the general onboarding flow', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en')
  })

  beforeEach(() => {
    mockedInvoke.mockReset()
    useSyncSetupStore.setState({ info: null, lockedEvent: false })
  })

  it('renders the sync card as the flow step, not a stacked second dialog', async () => {
    useSyncSetupStore.setState({ info: syncInfo() })
    useOnboardingStore.setState({
      step: 'sync',
      isDialogOpen: true,
      flowOwnsSyncOffer: true,
    })

    renderDialogs()

    const dialogs = await screen.findAllByRole('dialog')
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0].textContent).toContain('Sync your chats across devices')
  })

  it('declining in the flow closes it and defers the re-ask to the next launch', async () => {
    // State after a first decline: re-ask budget not yet exhausted.
    mockInvokeByCommand({ decline_sync_onboarding: syncInfo({ needs_onboarding: true }) })
    useSyncSetupStore.setState({ info: syncInfo() })
    useOnboardingStore.setState({
      step: 'sync',
      isDialogOpen: true,
      flowOwnsSyncOffer: true,
    })

    renderDialogs()
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))

    await waitFor(() => expect(useOnboardingStore.getState().isDialogOpen).toBe(false))
    // The standalone launch-time card must not pop over the just-finished
    // flow (ADR 04 §7: the re-ask happens at the NEXT launch).
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(useSyncSetupStore.getState().info?.needs_onboarding).toBe(true)
  })

  it('enabling in the flow completes bootstrap and closes the flow', async () => {
    mockInvokeByCommand({
      start_sync_onboarding: { passphrase: 'alpha bravo charlie delta echo' },
      complete_sync_onboarding: syncInfo({
        enabled: true,
        onboarded: true,
        needs_onboarding: false,
        engine_active: true,
      }),
    })
    useSyncSetupStore.setState({ info: syncInfo() })
    useOnboardingStore.setState({
      step: 'sync',
      isDialogOpen: true,
      flowOwnsSyncOffer: true,
    })

    renderDialogs()
    fireEvent.click(screen.getByRole('button', { name: /set up encryption/i }))
    expect(await screen.findByText('alpha bravo charlie delta echo')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: /turn on sync/i }))

    await waitFor(() => expect(useOnboardingStore.getState().isDialogOpen).toBe(false))
    expect(useOnboardingStore.getState().step).toBe('complete')
    expect(useSyncSetupStore.getState().info?.enabled).toBe(true)
  })

  it('silently joins an existing group from the flow step and closes it', async () => {
    mockInvokeByCommand({
      try_join_sync: syncInfo({
        enabled: true,
        onboarded: true,
        needs_onboarding: false,
        group_exists: true,
      }),
    })
    useSyncSetupStore.setState({ info: syncInfo({ group_exists: true }) })
    useOnboardingStore.setState({
      step: 'sync',
      isDialogOpen: true,
      flowOwnsSyncOffer: true,
    })

    renderDialogs()

    await waitFor(() => expect(useOnboardingStore.getState().isDialogOpen).toBe(false))
    expect(useSyncSetupStore.getState().info?.needs_onboarding).toBe(false)
  })

  it('shows the iOS-parity guidance inline when the join passphrase is wrong', async () => {
    // Silent adoption rejected (passphrase rung) → the join input renders;
    // a typed wrong-passphrase rejection must surface as inline guidance
    // copy, not a raw backend toast.
    mockInvokeByCommand({})
    // Lazy rejections: an eagerly-created rejected promise would trip the
    // unhandled-rejection detector before the component attaches its catch.
    mockedInvoke.mockImplementation(((
      cmd: string
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ) =>
      Promise.reject(
        cmd === 'try_join_sync' || cmd === 'unlock_sync'
          ? { code: 'wrongPassphrase', message: 'wrong passphrase' }
          : new Error(`unexpected command ${cmd}`)
      )) as never)
    useSyncSetupStore.setState({ info: syncInfo({ group_exists: true }) })
    useOnboardingStore.setState({
      step: 'sync',
      isDialogOpen: true,
      flowOwnsSyncOffer: true,
    })

    renderDialogs()

    const input = await screen.findByPlaceholderText('Sync passphrase')
    fireEvent.change(input, { target: { value: 'not the real one' } })
    fireEvent.click(screen.getByRole('button', { name: /join sync/i }))

    expect(
      await screen.findByText(
        "That passphrase doesn't match. Check the phrase you saved when sync was first enabled."
      )
    ).toBeInTheDocument()
    // The flow stays open for a retry.
    expect(useOnboardingStore.getState().isDialogOpen).toBe(true)
  })

  it('shows the standalone card when the general flow does not own the offer', async () => {
    // Upgrade path: general onboarding finished long ago, sync is new.
    useSyncSetupStore.setState({ info: syncInfo() })
    useOnboardingStore.setState({
      step: 'checking',
      isDialogOpen: false,
      flowOwnsSyncOffer: false,
    })

    renderDialogs()

    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('Sync your chats across devices')
  })
})

describe('standalone launch-time dialog', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en')
  })

  beforeEach(() => {
    mockedInvoke.mockReset()
    useSyncSetupStore.setState({ info: null, lockedEvent: false })
    useOnboardingStore.setState({
      step: 'checking',
      isDialogOpen: false,
      flowOwnsSyncOffer: false,
    })
  })

  it('closes for the rest of the session after one decline', async () => {
    // Backend state after a first decline: the re-ask budget is not yet
    // spent, so needs_onboarding stays true — the dialog must close
    // anyway (the re-ask happens at the NEXT launch, ADR 04 §7).
    mockInvokeByCommand({ decline_sync_onboarding: syncInfo({ needs_onboarding: true }) })
    useSyncSetupStore.setState({ info: syncInfo() })

    renderDialogs()
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(useSyncSetupStore.getState().info?.needs_onboarding).toBe(true)
  })

  it('renders a skippable notice instead of an offer when iCloud is unavailable', async () => {
    // No sync container: consent cannot be collected, so the card must
    // not offer enablement — only the notice and a one-click skip.
    mockInvokeByCommand({ decline_sync_onboarding: syncInfo({ needs_onboarding: true }) })
    useSyncSetupStore.setState({ info: syncInfo({ container_available: false }) })

    renderDialogs()

    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('iCloud Drive is not available on this device')
    expect(
      within(dialog).queryByRole('button', { name: /set up encryption|turn on sync|join sync/i })
    ).toBeNull()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Not now' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('asks for a sync folder instead of mentioning iCloud on Windows and Linux', async () => {
    // Folder provider, nothing chosen yet: the card must not talk about
    // iCloud, and picking a folder must continue into the bootstrap step.
    const chosen = syncInfo({
      provider: 'folder',
      sync_folder: 'C:\\Users\\me\\Dropbox\\ChatShell Sync',
    })
    mockInvokeByCommand({ set_sync_folder: chosen })
    vi.mocked(open).mockResolvedValue('C:\\Users\\me\\Dropbox')
    useSyncSetupStore.setState({
      info: syncInfo({ provider: 'folder', container_available: false }),
    })

    renderDialogs()

    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).not.toContain('iCloud Drive is not available')
    expect(dialog.textContent).toContain('a folder you choose')
    expect(within(dialog).queryByRole('button', { name: /set up encryption/i })).toBeNull()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose folder' }))

    await waitFor(() =>
      expect(mockedInvoke).toHaveBeenCalledWith('set_sync_folder', {
        path: 'C:\\Users\\me\\Dropbox',
      })
    )
    expect(
      await within(dialog).findByRole('button', { name: /set up encryption/i })
    ).toBeInTheDocument()
    expect(within(dialog).getByTestId('sync-folder-path').textContent).toBe(
      'C:\\Users\\me\\Dropbox\\ChatShell Sync'
    )
  })

  it('says which sync folder went missing', async () => {
    useSyncSetupStore.setState({
      info: syncInfo({
        provider: 'folder',
        sync_folder: '/mnt/nas/ChatShell Sync',
        container_available: false,
      }),
    })

    renderDialogs()

    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('The sync folder /mnt/nas/ChatShell Sync is not reachable')
    expect(within(dialog).getByRole('button', { name: 'Change folder' })).toBeInTheDocument()
  })
})
