import { describe, expect, it } from 'vitest'
import i18n from '@/lib/i18n'
import { SETTINGS_NAV, filterSettingsNav } from '../settings-nav'

const t = (key: string) => i18n.t(key, { ns: 'settings' })
const sectionsFor = (query: string) => filterSettingsNav(query, t).flatMap((g) => g.sections)

describe('filterSettingsNav', () => {
  it('keeps every group for an empty or blank query', () => {
    expect(filterSettingsNav('', t)).toBe(SETTINGS_NAV)
    expect(filterSettingsNav('   ', t)).toBe(SETTINGS_NAV)
  })

  it('matches section titles case-insensitively', () => {
    expect(sectionsFor('mcp SERVERS')).toEqual(['mcpServers'])
  })

  it('matches keywords that are not in the title', () => {
    expect(sectionsFor('jina')).toEqual(['webFetch'])
    expect(sectionsFor('dark')).toEqual(['general'])
  })

  it('requires every term to match and drops empty groups', () => {
    const groups = filterSettingsNav('log level', t)
    expect(groups.map((g) => g.sections)).toEqual([['advanced']])
    expect(filterSettingsNav('zzzz-nothing', t)).toEqual([])
  })
})
