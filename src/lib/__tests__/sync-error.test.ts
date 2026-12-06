import { describe, it, expect, beforeAll } from 'vitest'
import i18n from '@/lib/i18n'
import zhSync from '@/locales/zh-CN/sync.json'
import { syncErrorCopy } from '@/lib/sync-error'
import { useSyncSetupStore, type SyncSetupStateInfo } from '@/stores/syncSetupStore'

/** The rejection shape the Rust `SyncCommandError` serializes to. */
function typedError(code: string, message = 'detail') {
  return { code, message }
}

describe('syncErrorCopy', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en')
  })

  it('maps typed codes to the iOS-parity guidance copy', () => {
    expect(syncErrorCopy(typedError('wrongPassphrase'))).toBe(
      "That passphrase doesn't match. Check the phrase you saved when sync was first enabled."
    )
    expect(syncErrorCopy(typedError('corruptData'))).toBe(
      'The synced data in iCloud Drive appears damaged or was written by a newer version of ChatShell. Update the app on every device and try again.'
    )
    expect(syncErrorCopy(typedError('failed'))).toBe(
      "That didn't work. Check your connection to iCloud Drive and try again."
    )
  })
  it('names the sync folder instead of iCloud Drive for the folder provider', () => {
    useSyncSetupStore.setState({
      info: { provider: 'folder' } as SyncSetupStateInfo,
    })
    try {
      expect(syncErrorCopy(typedError('failed'))).toBe(
        "That didn't work. Check that your sync folder is reachable and try again."
      )
      expect(syncErrorCopy(typedError('corruptData'))).toContain('in your sync folder')
    } finally {
      useSyncSetupStore.setState({ info: null })
    }
  })

  it('passes legacy string rejections through unchanged', () => {
    // Pre-typed-error backend strings and unexpected shapes must not be
    // swallowed — the raw message stays visible for diagnostics.
    expect(syncErrorCopy(new Error('No sync target available'))).toBe('No sync target available')
    expect(syncErrorCopy('unlock failed')).toBe('unlock failed')
  })

  it('renders the localized copy when the language changes', async () => {
    await i18n.changeLanguage('zh-CN')
    try {
      expect(syncErrorCopy(typedError('wrongPassphrase'))).toBe(zhSync.errors.wrongPassphrase)
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
