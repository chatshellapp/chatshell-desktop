import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Maximize2 } from 'lucide-react'
import { BlockAction, BlockDialog, BlockFrame, CopyBlockAction } from './block-chrome'
import { cn } from '@/lib/utils'

// Markdown tables (design §4.17). Inline, the table fills the width; each
// column is at least 88px and at most 240px of natural width, and a table
// wider than the message scrolls horizontally instead of squeezing columns.
// Auto table layout only grows a column as rows stream in, so rendered
// rows never jump narrower, and the scroll container keeps its element
// identity across re-renders so the horizontal offset survives appends.
// Full screen re-fits the columns to the window (no 240px cap), pins the
// header, and lets each header be dragged wider.

type TableMode = 'inline' | 'fullscreen'

const TableModeContext = createContext<TableMode>('inline')

/** Tab-separated rows of a rendered table, for the clipboard. */
export function tableToTsv(table: HTMLTableElement): string {
  return Array.from(table.rows)
    .map((row) =>
      Array.from(row.cells)
        .map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())
        .join('\t')
    )
    .join('\n')
}

export function MarkdownTable({ children, flat }: { children?: ReactNode; flat: boolean }) {
  const { t } = useTranslation('attachments')
  const tableRef = useRef<HTMLTableElement>(null)
  const [fullscreen, setFullscreen] = useState(false)

  if (flat) {
    return (
      <div className="overflow-x-auto">
        <table className="w-max max-w-none border-collapse border border-border">{children}</table>
      </div>
    )
  }

  return (
    <BlockFrame
      data-markdown-table="true"
      actions={
        <>
          <CopyBlockAction
            label={t('copyTable')}
            getText={() => (tableRef.current ? tableToTsv(tableRef.current) : '')}
          />
          <BlockAction label={t('openTableFullScreen')} onClick={() => setFullscreen(true)}>
            <Maximize2 />
          </BlockAction>
        </>
      }
    >
      <div className="overflow-x-auto">
        <table
          ref={tableRef}
          className="min-w-full max-w-none border-collapse border border-border text-sm"
        >
          {children}
        </table>
      </div>
      <BlockDialog open={fullscreen} onOpenChange={setFullscreen} title={t('table')}>
        {/* No frame of its own: the table's grid is the only edge. */}
        <TableModeContext.Provider value="fullscreen">
          <table className="w-full border-collapse border border-border text-sm">{children}</table>
        </TableModeContext.Provider>
      </BlockDialog>
    </BlockFrame>
  )
}

export function MarkdownTableHeaderCell({
  children,
  flat,
}: {
  children?: ReactNode
  flat: boolean
}) {
  const mode = useContext(TableModeContext)
  if (mode === 'fullscreen') {
    return (
      <th className="sticky top-0 z-10 border border-border bg-muted px-3 py-1.5 text-left font-semibold">
        {/* Drag the corner to widen a column (the cell follows the div). */}
        <div className="min-w-[88px] resize-x overflow-hidden">{children}</div>
      </th>
    )
  }
  return (
    <th
      className={cn(
        'min-w-[88px] max-w-[240px] break-words border border-border bg-muted px-3 py-1 text-left font-semibold',
        flat ? 'text-xs' : 'text-sm'
      )}
    >
      {children}
    </th>
  )
}

export function MarkdownTableCell({ children, flat }: { children?: ReactNode; flat: boolean }) {
  const mode = useContext(TableModeContext)
  if (mode === 'fullscreen') {
    return (
      <td className="min-w-[88px] max-w-[40vw] break-words border border-border px-3 py-1.5 align-top">
        {children}
      </td>
    )
  }
  return (
    <td
      className={cn(
        'min-w-[88px] max-w-[240px] break-words border border-border px-3 py-1 align-top',
        flat ? 'text-xs' : 'text-sm'
      )}
    >
      {children}
    </td>
  )
}
