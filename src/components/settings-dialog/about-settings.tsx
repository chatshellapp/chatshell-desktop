// Settings > About: version and updates, plus ways to support the project or
// report a problem.

import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { openUrl } from '@tauri-apps/plugin-opener'
import { toast } from 'sonner'
import { Bug, Check, Download, Loader2, RefreshCw, Share2, Star } from 'lucide-react'

import appIcon from '@/assets/app-icon.png'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { logger } from '@/lib/logger'
import { formatBytes } from '@/lib/utils'
import { useUpdaterStore } from '@/stores/updaterStore'
import { ReleaseNotes } from './release-notes'
import { SettingsGroup, SettingsPage, SettingsRow } from './settings-layout'

const GITHUB_REPO_URL = 'https://github.com/chatshellapp/chatshell-desktop'
const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`

export function AboutSettings() {
  const { t } = useTranslation('settings')
  const status = useUpdaterStore((s) => s.status)
  const update = useUpdaterStore((s) => s.update)
  const version = useUpdaterStore((s) => s.currentVersion)
  const updateError = useUpdaterStore((s) => s.error)
  const downloadedBytes = useUpdaterStore((s) => s.downloadedBytes)
  const totalBytes = useUpdaterStore((s) => s.totalBytes)
  const autoCheckEnabled = useUpdaterStore((s) => s.autoCheckEnabled)
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates)
  const downloadUpdate = useUpdaterStore((s) => s.downloadUpdate)
  const installAndRestart = useUpdaterStore((s) => s.installAndRestart)
  const setAutoCheck = useUpdaterStore((s) => s.setAutoCheck)
  const skipCurrentVersion = useUpdaterStore((s) => s.skipCurrentVersion)
  const loadPreferences = useUpdaterStore((s) => s.loadPreferences)

  useEffect(() => {
    void loadPreferences()
  }, [loadPreferences])

  const busy = status === 'checking' || status === 'downloading' || status === 'installing'
  const availableUpdate = status === 'idle' ? update : null

  const handleCheck = async () => {
    const found = await checkForUpdates({ silent: false })
    if (found === null) {
      if (useUpdaterStore.getState().error) toast.error(t('updateCheckFailed'))
      else toast.success(t('updateUpToDate'))
    } else {
      toast.success(t('updateAvailableToast', { version: found.version }))
    }
  }

  const openExternal = async (url: string) => {
    try {
      await openUrl(url)
    } catch (error) {
      logger.error('Failed to open URL:', error)
      toast.error(String(error))
    }
  }

  const handleCopyRecommendation = async () => {
    try {
      await navigator.clipboard.writeText(t('aboutRecommendationText'))
      toast.success(t('aboutRecommendCopied'))
    } catch (error) {
      logger.error('Failed to copy recommendation:', error)
      toast.error(String(error))
    }
  }

  // One status line under the version, matching the updater's state.
  const statusLine =
    status === 'downloading'
      ? totalBytes > 0
        ? t('updateDownloadingProgress', {
            received: formatBytes(downloadedBytes),
            total: formatBytes(totalBytes),
          })
        : t('updateDownloading')
      : status === 'installing'
        ? t('updateInstalling')
        : status === 'checking'
          ? t('updateChecking')
          : status === 'ready'
            ? t('updateReadyToast')
            : availableUpdate
              ? t('updateAvailableLine', {
                  version: availableUpdate.version,
                  current: availableUpdate.currentVersion,
                })
              : null

  return (
    <SettingsPage section="about">
      <section className="grid gap-4 rounded-xl border bg-card p-5">
        <div className="flex items-center gap-4">
          <img src={appIcon} alt="" className="size-14 rounded-[14px] shadow-sm" />
          <div className="grid min-w-0 flex-1 gap-0.5">
            <h3 className="text-base font-semibold">ChatShell</h3>
            {version !== null && (
              <p className="text-sm text-muted-foreground" data-testid="about-version">
                {t('aboutVersionShort', { version })}
              </p>
            )}
            {statusLine && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
                {busy && <Loader2 className="size-3.5 animate-spin" />}
                {statusLine}
              </p>
            )}
            {updateError && <p className="text-xs text-destructive">{updateError}</p>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {availableUpdate && (
              <>
                <Button variant="ghost" size="sm" onClick={() => void skipCurrentVersion()}>
                  {t('updateSkipVersion')}
                </Button>
                <Button size="sm" onClick={() => void downloadUpdate()}>
                  <Download className="size-4" />
                  {t('updateDownloadButton')}
                </Button>
              </>
            )}
            {(status === 'ready' || status === 'installing') && (
              <Button
                size="sm"
                onClick={() => void installAndRestart()}
                disabled={status === 'installing'}
              >
                {status === 'installing' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Check className="size-4" />
                )}
                {t('updateReadyButton')}
              </Button>
            )}
            {!availableUpdate && status !== 'ready' && status !== 'installing' && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleCheck()}
                disabled={busy}
              >
                {status === 'checking' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <RefreshCw className="size-4" />
                )}
                {t('updateCheckButton')}
              </Button>
            )}
          </div>
        </div>
        {availableUpdate && (
          <ReleaseNotes version={availableUpdate.version} notes={availableUpdate.body} />
        )}
      </section>

      <SettingsGroup title={t('updateSectionTitle')}>
        <SettingsRow
          label={t('updateAutoCheckLabel')}
          description={t('updateAutoCheckDescription')}
          htmlFor="update-auto-check"
          control={
            <Switch
              id="update-auto-check"
              checked={autoCheckEnabled}
              onCheckedChange={(checked) => void setAutoCheck(checked)}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t('aboutCommunityGroup')} footer={t('aboutNoTelemetry')}>
        <SettingsRow
          label={t('aboutSupportTitle')}
          description={t('aboutSupportDescription')}
          control={
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void openExternal(GITHUB_REPO_URL)}
              >
                <Star className="size-4" />
                {t('aboutStarButton')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void handleCopyRecommendation()}>
                <Share2 className="size-4" />
                {t('aboutRecommendButton')}
              </Button>
            </>
          }
        />
        <SettingsRow
          label={t('aboutIssuesTitle')}
          description={t('aboutIssuesDescription')}
          control={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void openExternal(GITHUB_ISSUES_URL)}
            >
              <Bug className="size-4" />
              {t('aboutFileIssueButton')}
            </Button>
          }
        />
      </SettingsGroup>
    </SettingsPage>
  )
}
