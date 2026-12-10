import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import i18n from '@/lib/i18n'
import { useSyncSetupStore, type SyncSetupStateInfo } from '@/stores/syncSetupStore'
import { SyncSettingsSection } from '@/components/sync/sync-settings-section'
import { toast } from 'sonner'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const mockedInvoke = vi.mocked(invoke)

function syncInfo(overrides: Partial<SyncSetupStateInfo> = {}): SyncSetupStateInfo {
  return {
    enabled: false,
    onboarded: false,
    needs_onboarding: false,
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

function mockInvokeByCommand(results: Record<string, unknown>) {
  mockedInvoke.mockImplementation(((
    cmd: string
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) =>
    cmd in results
      ? results[cmd]
      : Promise.reject(new Error(`unexpected command ${cmd}`))) as never)
}

describe('SyncSettingsSection', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en')
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mockedInvoke.mockReset()
    useSyncSetupStore.setState({ info: null, lockedEvent: false })
  })

  it('offers the full onboarding card to a user who declined the launch ask', async () => {
    // Re-ask budget spent (declined twice): no dialog will ever show
    // again, so the settings entry must carry the whole consent +
    // passphrase bootstrap flow, not a bare enable toggle.
    mockInvokeByCommand({
      start_sync_onboarding: { passphrase: 'alpha bravo charlie delta echo' },
      complete_sync_onboarding: syncInfo({ enabled: true, onboarded: true, engine_active: true }),
    })
    useSyncSetupStore.setState({ info: syncInfo() })

    render(<SyncSettingsSection />)

    fireEvent.click(screen.getByRole('button', { name: 'Turn on sync' }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('Sync your chats across devices')
    fireEvent.click(within(dialog).getByRole('button', { name: /set up encryption/i }))
    expect(await within(dialog).findByText('alpha bravo charlie delta echo')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('checkbox'))
    fireEvent.click(within(dialog).getByRole('button', { name: /turn on sync/i }))

    await waitFor(() => expect(useSyncSetupStore.getState().info?.enabled).toBe(true))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText('Sync is on.')).toBeInTheDocument()
  })

  it('re-enables directly for a previously onboarded user (stop-publishing path)', async () => {
    mockInvokeByCommand({ enable_sync: syncInfo({ enabled: true, onboarded: true }) })
    useSyncSetupStore.setState({ info: syncInfo({ onboarded: true }) })

    render(<SyncSettingsSection />)

    fireEvent.click(screen.getByRole('button', { name: 'Turn on sync' }))

    await waitFor(() => expect(mockedInvoke).toHaveBeenCalledWith('enable_sync'))
    await waitFor(() => expect(screen.getByText('Sync is on.')).toBeInTheDocument())
  })

  it('offers no entry without an iCloud account, only the hint', () => {
    useSyncSetupStore.setState({
      info: syncInfo({ container_available: false }),
    })

    render(<SyncSettingsSection />)

    expect(screen.queryByRole('button', { name: 'Turn on sync' })).toBeNull()
    expect(screen.getByText(/iCloud Drive is not available on this device/)).toBeInTheDocument()
  })

  it('renders neither entry nor unavailable hint while sync info is unknown', () => {
    // info null = initial load window or a failed get_sync_setup_state:
    // availability is unknown, so the iCloud-required hint must not render.
    useSyncSetupStore.setState({ info: null })

    render(<SyncSettingsSection />)

    expect(screen.queryByRole('button', { name: 'Turn on sync' })).toBeNull()
    expect(screen.queryByText(/iCloud Drive is not available on this device/)).toBeNull()
    expect(screen.getByText('Sync is off.')).toBeInTheDocument()
  })

  it('re-resolves the sync state on mount so a mid-session iCloud sign-in shows the entry', async () => {
    // Stale launch-time info says no container; the user then signs into
    // iCloud and opens Settings — the mount refresh must flip the state
    // and reveal the onboarding entry.
    mockInvokeByCommand({
      get_sync_setup_state: syncInfo({ container_available: true }),
    })
    useSyncSetupStore.setState({ info: syncInfo({ container_available: false }) })

    render(<SyncSettingsSection />)

    expect(await screen.findByRole('button', { name: 'Turn on sync' })).toBeInTheDocument()
    expect(screen.queryByText(/iCloud Drive is not available on this device/)).toBeNull()
  })

  it('shows an iCloud upload stall while sync is on', () => {
    useSyncSetupStore.setState({
      info: syncInfo({
        enabled: true,
        onboarded: true,
        engine_active: true,
        icloud_transfer_issue: { kind: 'upload_stalled', minutes: 42 },
      }),
    })
    mockInvokeByCommand({ get_sync_setup_state: useSyncSetupStore.getState().info })

    render(<SyncSettingsSection />)

    expect(screen.getByRole('status').textContent).toContain(
      "iCloud Drive has not uploaded this device's changes for 42 minutes"
    )
  })

  it('warns instead of reporting success when Sync now finishes but iCloud is not uploading', async () => {
    // Incident 2026-12-05: every pass "flushed" locally while the Mac's
    // iCloud account could not get a CloudKit token, so nothing reached
    // the other devices. A green "Sync finished" hid that.
    const stalled = syncInfo({
      enabled: true,
      onboarded: true,
      engine_active: true,
      icloud_transfer_issue: { kind: 'upload_failed', detail: 'auth token' },
    })
    mockInvokeByCommand({
      get_sync_setup_state: stalled,
      sync_now: { enabled: true, action: 'flushed', rows_merged: 0, republished: true },
    })
    useSyncSetupStore.setState({ info: stalled })

    render(<SyncSettingsSection />)
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }))

    await waitFor(() => expect(toast.warning).toHaveBeenCalled())
    expect(vi.mocked(toast.warning).mock.calls[0][0]).toContain('cannot upload')
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('lets Windows and Linux users pick a sync folder before turning sync on', async () => {
    const none = syncInfo({ provider: 'folder', container_available: false })
    const chosen = syncInfo({
      provider: 'folder',
      sync_folder: '/home/me/Dropbox/ChatShell Sync',
    })
    mockInvokeByCommand({ get_sync_setup_state: none, set_sync_folder: chosen })
    vi.mocked(open).mockResolvedValue('/home/me/Dropbox')
    useSyncSetupStore.setState({ info: none })

    render(<SyncSettingsSection />)

    expect(screen.queryByText(/iCloud Drive is not available/)).toBeNull()
    expect(screen.queryByText(/through iCloud Drive \(ADR/)).toBeNull()
    expect(screen.getByText('No folder chosen')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Turn on sync' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Choose folder' }))

    expect(await screen.findByRole('button', { name: 'Turn on sync' })).toBeInTheDocument()
    expect(screen.getByTestId('sync-folder-path').textContent).toBe(
      '/home/me/Dropbox/ChatShell Sync'
    )
    expect(screen.getByRole('button', { name: 'Change folder' })).toBeInTheDocument()
  })

  it('surfaces a folder that cannot be used', async () => {
    const none = syncInfo({ provider: 'folder', container_available: false })
    mockedInvoke.mockImplementation(((cmd: string) =>
      cmd === 'set_sync_folder'
        ? Promise.reject('The folder is not writable: /readonly/ChatShell Sync')
        : Promise.resolve(none)) as never)
    vi.mocked(open).mockResolvedValue('/readonly')
    useSyncSetupStore.setState({ info: none })

    render(<SyncSettingsSection />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain('not writable')
  })
})
