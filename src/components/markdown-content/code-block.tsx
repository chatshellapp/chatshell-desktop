import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'
import { Maximize2 } from 'lucide-react'
import { useResolvedTheme } from '@/lib/theme'
import { BlockAction, BlockDialog, BlockFrame, CopyBlockAction } from './block-chrome'
import type { CodeBlockProps } from './types'

/** The highlighted code itself, without actions. */
export function HighlightedCode({
  language,
  code,
  flat = false,
  large = false,
}: {
  language: string
  code: string
  flat?: boolean
  /** The dialog view: a larger font. */
  large?: boolean
}) {
  const isDark = useResolvedTheme() === 'dark'
  return (
    <SyntaxHighlighter
      language={language || 'text'}
      style={isDark ? oneDark : oneLight}
      customStyle={{
        margin: 0,
        borderRadius: 'var(--radius-md)',
        fontSize: large ? '0.9375rem' : flat ? '0.75rem' : '0.875rem',
        background: isDark ? 'var(--card)' : '#fafafa',
      }}
      showLineNumbers={code.split('\n').length > 3}
      lineNumberStyle={{ userSelect: 'none', MozUserSelect: 'none', WebkitUserSelect: 'none' }}
      wrapLines
    >
      {code}
    </SyntaxHighlighter>
  )
}

/**
 * A fenced code block: just the highlighted code, no title bar or frame.
 * Copy and a full-size view float over its corner on hover; the full-size
 * view opens in a dialog named after the language.
 */
export function CodeBlock({ language, code, flat = false }: CodeBlockProps) {
  const { t } = useTranslation('attachments')
  const [open, setOpen] = useState(false)
  const title = language || 'text'

  return (
    <BlockFrame
      flat={flat}
      data-code-block={title}
      actions={
        <>
          <CopyBlockAction label={t('copyCode')} getText={() => code} />
          <BlockAction label={t('openFullScreen')} onClick={() => setOpen(true)}>
            <Maximize2 />
          </BlockAction>
        </>
      }
    >
      <HighlightedCode language={language} code={code} flat={flat} />
      <BlockDialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        toolbar={<CopyBlockAction label={t('copyCode')} getText={() => code} />}
      >
        <HighlightedCode language={language} code={code} large />
      </BlockDialog>
    </BlockFrame>
  )
}

/** A block's source in a dialog (Mermaid, SVG, OpenUI "view source"). */
export function SourceDialog({
  open,
  onOpenChange,
  title,
  language,
  code,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  language: string
  code: string
}) {
  const { t } = useTranslation('attachments')
  return (
    <BlockDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      toolbar={<CopyBlockAction label={t('copyCode')} getText={() => code} />}
    >
      <HighlightedCode language={language} code={code} large />
    </BlockDialog>
  )
}
