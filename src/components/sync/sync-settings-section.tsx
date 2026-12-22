import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { CloudCog, CloudUpload, KeyRound, Loader2, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { syncErrorCopy } from '@/lib/sync-error'
import { SyncOnboardingCard } from '@/components/sync/sync-onboarding-card'
import { SyncFolderPicker } from '@/components/sync/sync-folder-picker'
import { useSyncSetupStore, type ICloudTransferIssue } from '@/stores/syncSetupStore'
import {
  SettingsGroup,
  SettingsRow,
  SettingsRowIcon,
} from '@/components/settings-dialog/settings-layout'

/** User-facing text for an iCloud Drive transfer problem. */
function transferIssueText(t: TFunction<'sync'>, issue: ICloudTransferIssue): string {
  switch (issue.kind) {
    case 'upload_failed':
      return t('settings.transferUploadFailed', { detail: issue.detail })
    case 'download_failed':
      return t('settings.transferDownloadFailed', { detail: issue.detail })
    case 'upload_stalled':
      return t('settings.transferUploadStalled', { minutes: issue.minutes })
  }
}

/**
 * Settings surface for sync enablement (ADR 04 §7): status, re-enable,
 * two-tier disable (stop publishing — default, peers untouched — versus
 * delete my cloud data, destructive and separately confirmed), and the
 * manual escape hatches for a broken auto-sync: Sync now (full pass that
 * also rebuilds a wedged engine), Force publish (unconditional version
 * bump for stranded rows), and the passphrase unlock when the content key
 * cannot be resolved automatically.
 *
 * This is also the always-available entry for a user who declined the
 * onboarding card (after the re-ask budget is spent, the ONLY entry):
 * "Turn on sync" opens the same onboarding card the launch dialog shows,
 * so consent + passphrase bootstrap + join are never bypassed.
 *
 * On macOS the transport is iCloud Drive: without an iCloud account (no
 * sync container) no entry is offered — only an explanatory hint. On
 * Windows and Linux the transport is a user-chosen synced folder, picked
 * (or changed) right here; "Turn on sync" appears once it is reachable.
 */
export function SyncSettingsSection() {
  const { t } = useTranslation('sync')
  const { info, refreshInfo, enable, disable, unlock, syncNow, forcePublish } = useSyncSetupStore()
  const [busy, setBusy] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [unlockOpen, setUnlockOpen] = useState(false)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [errorText, setErrorText] = useState<string | null>(null)

  const enabled = info?.enabled ?? false
  const onboarded = info?.onboarded ?? false
  const containerAvailable = info?.container_available ?? false
  const needsPassphrase = info?.needs_passphrase ?? false
  const lastError = info?.last_pass_error ?? null
  const transferIssue = info?.icloud_transfer_issue ?? null
  const folderProvider = info?.provider === 'folder'
  const syncFolder = info?.sync_folder ?? null
  // Provider-specific copy: `_folder` keys override the iCloud wording.
  const copy = { context: folderProvider ? 'folder' : undefined }

  // The sync state was loaded once at launch; the user may have signed
  // into iCloud since (the onboarding notice and the hint here both point
  // them back to Settings). Re-resolve the container exactly when this
  // section becomes visible so the enable entry is not stuck on a stale
  // `container_available`.
  useEffect(() => {
    void refreshInfo()
  }, [refreshInfo])

  async function handleEnable() {
    setBusy(true)
    try {
      await enable()
      toast.success(t('settings.statusEnabled'))
    } catch (err) {
      toast.error(syncErrorCopy(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleDisable(deleteCloudData: boolean) {
    setBusy(true)
    try {
      const summary = await disable(deleteCloudData)
      toast.info(summary)
      setDeleteOpen(false)
    } catch (err) {
      toast.error(syncErrorCopy(err))
    } finally {
      setBusy(false)
    }
  }

  /** A pass that finished locally is not a success when iCloud Drive is not
   * transferring: say so instead of a green "Sync finished". */
  function reportPassResult(action: string, rows: number) {
    const issue = useSyncSetupStore.getState().info?.icloud_transfer_issue ?? null
    const done = t('settings.syncNowDone', { action, rows })
    if (issue) toast.warning(`${done}. ${transferIssueText(t, issue)}`)
    else toast.success(done)
  }

  async function handleSyncNow() {
    setBusy(true)
    try {
      const result = await syncNow()
      if (result.enabled) {
        reportPassResult(result.action, result.rows_merged)
      } else {
        toast.info(t('settings.statusDisabled'))
      }
    } catch (err) {
      toast.error(syncErrorCopy(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleForcePublish() {
    setBusy(true)
    try {
      const result = await forcePublish()
      if (result.enabled) {
        reportPassResult(result.action, result.rows_merged)
      } else {
        toast.info(t('settings.statusDisabled'))
      }
    } catch (err) {
      toast.error(syncErrorCopy(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleUnlock() {
    setBusy(true)
    setErrorText(null)
    try {
      await unlock(passphrase)
      toast.success(t('locked.unlocked'))
      setUnlockOpen(false)
      setPassphrase('')
    } catch (err) {
      setErrorText(syncErrorCopy(err))
    } finally {
      setBusy(false)
    }
  }

  function openUnlockDialog() {
    setPassphrase('')
    setErrorText(null)
    setUnlockOpen(true)
  }

  const statusBadge = !enabled ? null : needsPassphrase ? (
    <Badge variant="outline" className="border-warning/40 text-warning">
      {t('settings.badgeLocked')}
    </Badge>
  ) : (
    <Badge variant="secondary">{t('settings.badgeOn')}</Badge>
  )

  return (
    <>
      <SettingsGroup title={t('settings.title')} description={t('settings.description', copy)}>
        <SettingsRow
          media={<SettingsRowIcon icon={CloudCog} />}
          label={
            <>
              {enabled ? t('settings.statusEnabled') : t('settings.statusDisabled')}
              {statusBadge}
            </>
          }
          description={enabled && needsPassphrase ? t('settings.statusLocked') : undefined}
          control={
            <>
              {!enabled && containerAvailable && (
                <Button
                  onClick={onboarded ? handleEnable : () => setOnboardingOpen(true)}
                  disabled={busy}
                >
                  {busy && <Loader2 className="size-4 animate-spin" />}
                  {t('settings.enable')}
                </Button>
              )}
              {enabled && needsPassphrase && (
                <Button variant="outline" size="sm" onClick={openUnlockDialog} disabled={busy}>
                  <KeyRound className="size-4" />
                  {t('settings.unlock')}
                </Button>
              )}
              {enabled && (
                <Button variant="outline" size="sm" onClick={handleSyncNow} disabled={busy}>
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <RefreshCw className="size-4" />
                  )}
                  {t('settings.syncNow')}
                </Button>
              )}
            </>
          }
        >
          {enabled && lastError && (
            <p className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
              {t('settings.lastErrorPrefix')} {lastError}
            </p>
          )}
          {enabled && transferIssue && (
            <p
              className="rounded-md bg-warning/10 px-2.5 py-1.5 text-xs text-warning"
              role="status"
            >
              {transferIssueText(t, transferIssue)}
            </p>
          )}
          {!folderProvider && !enabled && info !== null && !containerAvailable && (
            <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
              {t('settings.icloudRequired')}
            </p>
          )}
        </SettingsRow>

        {folderProvider && (
          <div className="grid gap-2 px-4 py-3.5">
            {syncFolder && !containerAvailable ? (
              <p className="text-xs text-warning" role="status">
                {t('folder.missing', { path: syncFolder })}
              </p>
            ) : (
              !syncFolder && (
                <p className="text-xs text-muted-foreground">{t('folder.explainer')}</p>
              )
            )}
            <SyncFolderPicker />
            <p className="text-xs text-muted-foreground">{t('folder.otherDevices')}</p>
          </div>
        )}
      </SettingsGroup>

      {enabled && (
        <SettingsGroup title={t('settings.manageGroup')}>
          <SettingsRow
            label={t('settings.forcePublish')}
            description={t('settings.forcePublishHint', copy)}
            control={
              <Button variant="outline" size="sm" onClick={handleForcePublish} disabled={busy}>
                <CloudUpload className="size-4" />
                {t('settings.forcePublish')}
              </Button>
            }
          />
          <SettingsRow
            label={t('settings.stopPublishing')}
            description={t('settings.stopPublishingDescription')}
            control={
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleDisable(false)}
                disabled={busy}
              >
                {t('settings.stopPublishing')}
              </Button>
            }
          />
          <SettingsRow
            label={t('settings.deleteCloudData')}
            description={t('settings.deleteDescription', copy)}
            control={
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setDeleteOpen(true)}
                disabled={busy}
              >
                <Trash2 className="size-4" />
                {t('settings.deleteCloudData')}
              </Button>
            }
          />
        </SettingsGroup>
      )}

      <Dialog open={unlockOpen} onOpenChange={setUnlockOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('locked.dialogTitle')}</DialogTitle>
            <DialogDescription>{t('locked.dialogDescription')}</DialogDescription>
          </DialogHeader>
          <Input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && passphrase && !busy) void handleUnlock()
            }}
            placeholder={t('locked.placeholder')}
          />
          {errorText && <p className="text-sm text-destructive">{errorText}</p>}
          <DialogFooter>
            <Button onClick={handleUnlock} disabled={!passphrase || busy}>
              {t('locked.unlock')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="h-5 w-5" />
              {t('settings.deleteTitle')}
            </DialogTitle>
            <DialogDescription>{t('settings.deleteDescription', copy)}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setDeleteOpen(false)} disabled={busy}>
              {t('settings.deleteCancel')}
            </Button>
            <Button variant="destructive" onClick={() => handleDisable(true)} disabled={busy}>
              {t('settings.deleteConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={onboardingOpen} onOpenChange={setOnboardingOpen}>
        <DialogContent className="sm:max-w-md" showCloseButton={false}>
          <SyncOnboardingCard onDone={() => setOnboardingOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  )
}
