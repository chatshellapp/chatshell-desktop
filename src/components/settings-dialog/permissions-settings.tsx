// Settings > Permissions: how tool calls (built-in and MCP) are approved,
// the OS sandbox behind Auto mode, saved command rules, and what the
// terminal can see.

import { useTranslation } from 'react-i18next'
import { Box } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useSandboxStatus } from '@/lib/permission-mode'
import { BashEnvironment } from './bash-environment'
import { DefaultPermissionMode } from './default-permission-mode'
import { RememberedApprovals } from './remembered-approvals'
import { SavedRules } from './saved-rules'
import { SettingsCard } from './settings-card'
import { SettingsPage } from './settings-layout'
import { ShellSettings } from './shell-settings'

function SandboxStatusCard() {
  const { t } = useTranslation('settings')
  const status = useSandboxStatus()
  if (!status) return null
  const backend =
    status.backend === 'seatbelt'
      ? t('sandboxBackendSeatbelt')
      : status.backend === 'bubblewrap'
        ? t('sandboxBackendBubblewrap')
        : status.backend === 'mxc'
          ? t('sandboxBackendMxc')
          : null
  const description = status.available
    ? status.backend === 'mxc'
      ? `${t('sandboxStatusAvailable')} ${t('sandboxMxcBackgroundNote')}`
      : t('sandboxStatusAvailable')
    : t('sandboxStatusUnavailable')
  return (
    <SettingsCard
      icon={Box}
      title={t('sandboxStatus')}
      description={description}
      action={
        <Badge
          variant={status.available ? 'secondary' : 'outline'}
          data-testid="sandbox-status-badge"
        >
          {status.available ? backend : t('sandboxNotAvailable')}
        </Badge>
      }
    />
  )
}

export function PermissionsSettings() {
  return (
    <SettingsPage section="permissions">
      <DefaultPermissionMode />
      <SandboxStatusCard />
      <RememberedApprovals />
      <SavedRules />
      <ShellSettings />
      <BashEnvironment />
    </SettingsPage>
  )
}
