import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { open } from '@tauri-apps/plugin-dialog'
import { toast } from 'sonner'
import { FolderOpen, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useSyncSetupStore } from '@/stores/syncSetupStore'
import { logger } from '@/lib/logger'

/**
 * Sync folder selection for the `folder` provider (Windows, Linux): shows
 * the folder in use, if any, and a button that opens the native folder
 * picker. The backend validates writability and nests the "ChatShell Sync"
 * data folder inside the pick, so a bad choice fails here instead of on the
 * first sync pass.
 */
export function SyncFolderPicker({
  variant = 'outline',
  onChosen,
}: {
  variant?: 'default' | 'outline'
  onChosen?: () => void
}) {
  const { t } = useTranslation('sync')
  const folder = useSyncSetupStore((state) => state.info?.sync_folder ?? null)
  const setFolder = useSyncSetupStore((state) => state.setFolder)
  const [busy, setBusy] = useState(false)

  async function handleChoose() {
    let selected: string | string[] | null
    try {
      selected = await open({
        directory: true,
        multiple: false,
        title: t('folder.dialogTitle'),
      })
    } catch (err) {
      logger.error('Failed to open the sync folder dialog:', err)
      return
    }
    if (!selected) return
    const path = Array.isArray(selected) ? selected[0] : selected
    setBusy(true)
    try {
      await setFolder(path)
      onChosen?.()
    } catch (err) {
      logger.error('Failed to set the sync folder:', err)
      toast.error(t('folder.error', { detail: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">{t('folder.label')}</span>
        <Button variant={variant} size="sm" onClick={handleChoose} disabled={busy}>
          {busy ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <FolderOpen className="mr-2 h-4 w-4" />
          )}
          {folder ? t('folder.change') : t('folder.choose')}
        </Button>
      </div>
      <p
        className="rounded-md border bg-muted/50 px-2 py-1 font-mono text-xs break-all"
        data-testid="sync-folder-path"
      >
        {folder ?? t('folder.none')}
      </p>
    </div>
  )
}
