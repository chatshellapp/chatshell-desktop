import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import i18n from '@/lib/i18n'
import { MarkdownContent } from '../index'
import { tableToTsv } from '../markdown-table'

void i18n

const TABLE = '| Name | Size |\n| --- | --- |\n| a.txt | 1 KB |\n| b.txt | 2 KB |'

describe('MarkdownTable', () => {
  it('renders a full-width, horizontally scrolling table that copies as TSV', () => {
    const { container } = render(<MarkdownContent content={TABLE} />)

    // No card title; the actions float over the table
    expect(screen.queryByText('Table')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy table' }).parentElement).toHaveClass('absolute')
    const table = container.querySelector('table') as HTMLTableElement
    expect(table.parentElement).toHaveClass('overflow-x-auto')
    expect(table).toHaveClass('min-w-full')
    expect(tableToTsv(table)).toBe('Name\tSize\na.txt\t1 KB\nb.txt\t2 KB')
  })

  it('opens a full-screen view with a sticky header', () => {
    render(<MarkdownContent content={TABLE} />)

    fireEvent.click(screen.getByRole('button', { name: 'Open table full screen' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.querySelector('th')).toHaveClass('sticky')
  })
})
