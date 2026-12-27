import { describe, it, expect } from 'vitest'
import type { TFunction } from 'i18next'
import { localizePreview } from '../message-preview'

const t = ((key: string) => `<${key}>`) as unknown as TFunction

describe('localizePreview', () => {
  it('translates each block-label marker', () => {
    expect(localizePreview('Weekly: [\uE000table\uE001] then [\uE000diagram\uE001]', t)).toBe(
      'Weekly: [<sidebar:previewBlock.table>] then [<sidebar:previewBlock.diagram>]'
    )
  })

  it('leaves text without markers unchanged', () => {
    expect(localizePreview('Run this: [rust] [Quarterly growth]', t)).toBe(
      'Run this: [rust] [Quarterly growth]'
    )
  })

  it('shows an unknown key as itself', () => {
    expect(localizePreview('[\uE000video\uE001]', t)).toBe('[video]')
  })
})
