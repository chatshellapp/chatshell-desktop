// Settings navigation: which sections exist, how the sidebar groups them,
// and how the sidebar search matches them. Titles, descriptions and search
// keywords are translation keys in the `settings` namespace, so search
// works in every UI language.

import {
  Bot,
  ChartColumn,
  Cloud,
  FileDown,
  Heart,
  Plug,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react'

export type SettingsSectionId =
  | 'llmProvider'
  | 'auxModels'
  | 'builtInTools'
  | 'mcpServers'
  | 'permissions'
  | 'skills'
  | 'webFetch'
  | 'webSearch'
  | 'general'
  | 'visuals'
  | 'sync'
  | 'advanced'
  | 'about'

export interface SettingsSectionMeta {
  icon: LucideIcon
  /** Key of the one-line description under the page title. */
  descriptionKey: string
}

// The section title key is the section id itself; keywords live under
// `navKeywords.<id>` as a comma-separated list.
export const SETTINGS_SECTIONS: Record<SettingsSectionId, SettingsSectionMeta> = {
  llmProvider: { icon: Bot, descriptionKey: 'llmProviderSectionDescription' },
  auxModels: { icon: Sparkles, descriptionKey: 'auxModelsSectionDescription' },
  builtInTools: { icon: Wrench, descriptionKey: 'builtinToolsDescription' },
  mcpServers: { icon: Plug, descriptionKey: 'mcpServersDescription' },
  permissions: { icon: Shield, descriptionKey: 'permissionsSectionDescription' },
  skills: { icon: Zap, descriptionKey: 'skillsDescription' },
  webFetch: { icon: FileDown, descriptionKey: 'webFetchSectionDescription' },
  webSearch: { icon: Search, descriptionKey: 'webSearchSectionDescription' },
  general: { icon: SlidersHorizontal, descriptionKey: 'generalSectionDescription' },
  visuals: { icon: ChartColumn, descriptionKey: 'visualsSectionDescription' },
  sync: { icon: Cloud, descriptionKey: 'syncSectionDescription' },
  advanced: { icon: Settings, descriptionKey: 'advancedSectionDescription' },
  about: { icon: Heart, descriptionKey: 'aboutSectionDescription' },
}

export interface SettingsNavGroup {
  /** Key of the group heading in the sidebar. */
  labelKey: string
  sections: SettingsSectionId[]
}

export const SETTINGS_NAV: SettingsNavGroup[] = [
  { labelKey: 'navGroups.ai', sections: ['llmProvider', 'auxModels'] },
  {
    labelKey: 'navGroups.tools',
    sections: ['builtInTools', 'mcpServers', 'skills', 'permissions', 'webFetch', 'webSearch'],
  },
  { labelKey: 'navGroups.app', sections: ['general', 'visuals', 'sync'] },
  { labelKey: 'navGroups.system', sections: ['advanced', 'about'] },
]

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = 'llmProvider'

/**
 * Groups whose sections match `query` in their title, description or
 * keywords (case-insensitive, every whitespace-separated term must match).
 * Groups left without sections are dropped; an empty query keeps all.
 */
export function filterSettingsNav(
  query: string,
  translate: (key: string) => string,
  nav: SettingsNavGroup[] = SETTINGS_NAV
): SettingsNavGroup[] {
  const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return nav
  const matches = (section: SettingsSectionId) => {
    const haystack = [
      translate(section),
      translate(SETTINGS_SECTIONS[section].descriptionKey),
      translate(`navKeywords.${section}`),
    ]
      .join(' ')
      .toLocaleLowerCase()
    return terms.every((term) => haystack.includes(term))
  }
  return nav
    .map((group) => ({ ...group, sections: group.sections.filter(matches) }))
    .filter((group) => group.sections.length > 0)
}
