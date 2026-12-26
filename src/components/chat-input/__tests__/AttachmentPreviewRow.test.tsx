import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { AttachmentPreviewRow } from '../AttachmentPreviewRow'
import type { Attachment } from '../types'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

const attachments: Attachment[] = [
  { id: 'a', type: 'image', name: 'first.png', base64: 'data:image/png;base64,QQ==' },
  { id: 'b', type: 'file', name: 'notes.md', content: '# hi', size: 4 },
  { id: 'c', type: 'image', name: 'second.png', base64: 'data:image/png;base64,Qg==' },
]

function renderRow() {
  const handlers = { onRemove: vi.fn(), onImageClick: vi.fn(), onFileClick: vi.fn() }
  render(<AttachmentPreviewRow attachments={attachments} {...handlers} />)
  return handlers
}

describe('AttachmentPreviewRow', () => {
  it('renders image tiles as thumbnails and files as named icon tiles', () => {
    renderRow()

    expect(screen.getByRole('img', { name: 'first.png' })).toHaveAttribute(
      'src',
      'data:image/png;base64,QQ=='
    )
    expect(screen.getByText('notes.md')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'notes.md' })).not.toBeInTheDocument()
  })

  it('opens images by their index among images and files by id', () => {
    const { onImageClick, onFileClick } = renderRow()

    fireEvent.click(screen.getByRole('button', { name: 'second.png' }))
    expect(onImageClick).toHaveBeenCalledWith(1)

    fireEvent.click(screen.getByRole('button', { name: 'notes.md' }))
    expect(onFileClick).toHaveBeenCalledWith('b')
  })

  it('removes a tile through its corner badge', () => {
    const { onRemove } = renderRow()

    fireEvent.click(screen.getAllByRole('button', { name: 'removeAttachment' })[1])
    expect(onRemove).toHaveBeenCalledWith('b')
  })
})
