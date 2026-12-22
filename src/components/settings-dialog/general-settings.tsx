// Settings > General: theme and interface language, both per device.

import { useState } from 'react'
import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { changeLanguage, getCurrentLanguage, supportedLanguages } from '@/lib/i18n'
import type { SupportedLanguage } from '@/lib/i18n'
import { logger } from '@/lib/logger'
import { THEME_PREFERENCES, useThemeStore, type ThemePreference } from '@/lib/theme'
import { SettingsGroup, SettingsPage, SettingsRow } from './settings-layout'
import { SettingsSelect } from './settings-select'

const THEME_OPTIONS: Record<ThemePreference, { labelKey: string; icon: LucideIcon }> = {
  system: { labelKey: 'themeSystem', icon: Monitor },
  light: { labelKey: 'themeLight', icon: Sun },
  dark: { labelKey: 'themeDark', icon: Moon },
}

export function GeneralSettings() {
  const { t } = useTranslation('settings')
  const preference = useThemeStore((state) => state.preference)
  const setPreference = useThemeStore((state) => state.setPreference)
  const [language, setLanguage] = useState<SupportedLanguage>(getCurrentLanguage)

  const handleLanguageChange = async (code: SupportedLanguage) => {
    try {
      await changeLanguage(code)
      setLanguage(code)
    } catch (error) {
      logger.error('Failed to change language:', error)
    }
  }

  return (
    <SettingsPage section="general">
      <SettingsGroup title={t('appearance')}>
        <SettingsRow
          label={t('theme')}
          description={t('themeDescription')}
          control={
            <SegmentedControl
              value={preference}
              onValueChange={(value) => setPreference(value as ThemePreference)}
              aria-label={t('theme')}
            >
              {THEME_PREFERENCES.map((option) => {
                const { labelKey, icon: Icon } = THEME_OPTIONS[option]
                return (
                  <SegmentedControlItem key={option} value={option}>
                    <Icon />
                    {t(labelKey)}
                  </SegmentedControlItem>
                )
              })}
            </SegmentedControl>
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t('language')}>
        <SettingsRow
          label={t('language')}
          description={t('languageDescription')}
          htmlFor="settings-language"
          control={
            <SettingsSelect
              id="settings-language"
              value={language}
              onValueChange={(code) => void handleLanguageChange(code)}
              options={supportedLanguages.map((lang) => ({ value: lang.code, label: lang.name }))}
            />
          }
        />
      </SettingsGroup>
    </SettingsPage>
  )
}
