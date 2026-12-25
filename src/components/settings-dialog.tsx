// The Settings dialog: a grouped, searchable sidebar of sections and the
// active section's page. Each section lives in `settings-dialog/` and loads
// its own data when shown.

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from '@/components/ui/sidebar'
import { ProviderSettingsPanel } from '@/components/provider-settings-dialog/provider-settings-panel'
import { SyncSettingsSection } from '@/components/sync/sync-settings-section'
import { AboutSettings } from '@/components/settings-dialog/about-settings'
import { AdvancedSettings } from '@/components/settings-dialog/advanced-settings'
import { AuxModelsSettings } from '@/components/settings-dialog/aux-models-settings'
import { BuiltinToolsSettings } from '@/components/settings-dialog/builtin-tools-settings'
import { GeneralSettings } from '@/components/settings-dialog/general-settings'
import { McpServersSettings } from '@/components/settings-dialog/mcp-servers-settings'
import { PermissionsSettings } from '@/components/settings-dialog/permissions-settings'
import { SettingsPage } from '@/components/settings-dialog/settings-layout'
import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_SECTIONS,
  filterSettingsNav,
  type SettingsSectionId,
} from '@/components/settings-dialog/settings-nav'
import { SkillsSettings } from '@/components/settings-dialog/skills-settings'
import { VisualsSettings } from '@/components/settings-dialog/visuals-settings'
import { WebFetchSettings } from '@/components/settings-dialog/web-fetch-settings'
import { WebSearchSettings } from '@/components/settings-dialog/web-search-settings'

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

function SectionContent({
  section,
  open,
  onClose,
}: {
  section: SettingsSectionId
  open: boolean
  onClose: () => void
}) {
  switch (section) {
    case 'llmProvider':
      return (
        <SettingsPage section="llmProvider" bleed>
          <ProviderSettingsPanel open={open} />
        </SettingsPage>
      )
    case 'auxModels':
      return <AuxModelsSettings />
    case 'builtInTools':
      return <BuiltinToolsSettings />
    case 'mcpServers':
      return <McpServersSettings />
    case 'permissions':
      return <PermissionsSettings />
    case 'skills':
      return <SkillsSettings />
    case 'webFetch':
      return <WebFetchSettings />
    case 'webSearch':
      return <WebSearchSettings />
    case 'general':
      return <GeneralSettings />
    case 'visuals':
      return <VisualsSettings />
    case 'sync':
      return (
        <SettingsPage section="sync">
          <SyncSettingsSection />
        </SettingsPage>
      )
    case 'advanced':
      return <AdvancedSettings onClose={onClose} />
    case 'about':
      return <AboutSettings />
  }
}

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const [activeSection, setActiveSection] =
    React.useState<SettingsSectionId>(DEFAULT_SETTINGS_SECTION)
  const [query, setQuery] = React.useState('')

  const nav = filterSettingsNav(query, (key) => t(key))
  const firstMatch = nav[0]?.sections[0]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="h-[min(720px,calc(100vh-4rem))] gap-0 overflow-hidden p-0 md:max-w-[780px] lg:max-w-[1000px]">
        <DialogTitle className="sr-only">{tc('settings')}</DialogTitle>
        <DialogDescription className="sr-only">{tc('settings')}</DialogDescription>
        <SidebarProvider className="h-full min-h-0 min-w-0 items-stretch">
          <Sidebar collapsible="none" className="hidden border-r md:flex">
            <SidebarHeader className="gap-3 px-3 pt-5 pb-2">
              <h2 className="px-1 text-base font-semibold">{tc('settings')}</h2>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <SidebarInput
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && firstMatch) setActiveSection(firstMatch)
                  }}
                  placeholder={t('searchSettings')}
                  aria-label={t('searchSettings')}
                  className="pl-8"
                />
              </div>
            </SidebarHeader>
            <SidebarContent className="gap-0 pb-3">
              {nav.length === 0 && (
                <p className="px-4 py-3 text-xs text-muted-foreground">{t('noMatchingSettings')}</p>
              )}
              {nav.map((group) => (
                <SidebarGroup key={group.labelKey} className="py-0.5">
                  <SidebarGroupLabel className="h-7">{t(group.labelKey)}</SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {group.sections.map((section) => {
                        const Icon = SETTINGS_SECTIONS[section].icon
                        return (
                          <SidebarMenuItem key={section}>
                            <SidebarMenuButton
                              isActive={section === activeSection}
                              onClick={() => setActiveSection(section)}
                            >
                              <Icon />
                              <span>{t(section)}</span>
                            </SidebarMenuButton>
                          </SidebarMenuItem>
                        )
                      })}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}
            </SidebarContent>
          </Sidebar>
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <SectionContent
              key={activeSection}
              section={activeSection}
              open={open}
              onClose={() => onOpenChange(false)}
            />
          </main>
        </SidebarProvider>
      </DialogContent>
    </Dialog>
  )
}
