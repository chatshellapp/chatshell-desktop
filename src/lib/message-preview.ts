import type { TFunction } from 'i18next'

// A conversation preview (`last_message`) carries generic block titles as
// markers, U+E000 key U+E001, which the backend writes for blocks with no
// title of their own (see chatshell-agent-core `message_preview`).
const BLOCK_LABEL = /\uE000([a-z]+)\uE001/g

const BLOCK_LABEL_KEYS: Record<string, string> = {
  code: 'sidebar:previewBlock.code',
  diagram: 'sidebar:previewBlock.diagram',
  figure: 'sidebar:previewBlock.figure',
  chart: 'sidebar:previewBlock.chart',
  data: 'sidebar:previewBlock.data',
  table: 'sidebar:previewBlock.table',
}

/** A preview with each block-label marker replaced by its translation. */
export function localizePreview(preview: string, t: TFunction): string {
  return preview.replace(BLOCK_LABEL, (_, key: string) => {
    const translationKey = BLOCK_LABEL_KEYS[key]
    return translationKey ? t(translationKey) : key
  })
}
