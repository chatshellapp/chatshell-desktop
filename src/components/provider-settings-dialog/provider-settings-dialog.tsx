// Standalone provider settings (onboarding, composer setup CTA): the same
// page header and panel as Settings > LLM Provider, hosted in its own dialog.

import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { SidebarProvider } from '@/components/ui/sidebar'
import { SettingsPage } from '@/components/settings-dialog/settings-layout'
import type { ProviderSettingsDialogProps } from './types'
import { ProviderSettingsPanel } from './provider-settings-panel'

export function ProviderSettingsDialog({
  open,
  onOpenChange,
  initialProviderId,
}: ProviderSettingsDialogProps) {
  const { t } = useTranslation('providers')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="h-[min(640px,calc(100vh-4rem))] gap-0 overflow-hidden p-0 md:max-w-[700px] lg:max-w-[900px]">
        <DialogTitle className="sr-only">{t('dialogTitle')}</DialogTitle>
        <DialogDescription className="sr-only">{t('dialogDescription')}</DialogDescription>
        <SidebarProvider className="h-full min-h-0 min-w-0 items-stretch">
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <SettingsPage section="llmProvider" bleed>
              <ProviderSettingsPanel
                open={open}
                onOpenChange={onOpenChange}
                initialProviderId={initialProviderId}
                onCancel={() => onOpenChange(false)}
              />
            </SettingsPage>
          </main>
        </SidebarProvider>
      </DialogContent>
    </Dialog>
  )
}
