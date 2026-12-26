import { useTranslation } from 'react-i18next'
import { Globe, Plug, X } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { formatBytes } from '@/lib/utils'
import {
  AttachmentThumbnail,
  iconForMimeType,
} from '@/components/attachment-preview/attachment-thumbnail'
import { getDomain } from '@/components/attachment-preview/utils'
import { type Attachment, getMimeType } from './types'

interface AttachmentPreviewRowProps {
  attachments: Attachment[]
  onRemove: (id: string) => void
  onImageClick: (imageIndex: number) => void
  onFileClick: (fileId: string) => void
}

// File cards show the extension and size, e.g. "PDF · 1.2 MB"
function cardSubtitle(attachment: Attachment): string {
  const ext = attachment.name.includes('.') ? attachment.name.split('.').pop()!.toUpperCase() : ''
  const size = attachment.size !== undefined ? formatBytes(attachment.size) : ''
  return [ext, size].filter(Boolean).join(' · ')
}

function tileIcon(attachment: Attachment) {
  switch (attachment.type) {
    case 'webpage':
      return Globe
    case 'tools':
      return Plug
    case 'image':
      return iconForMimeType('image/')
    case 'file':
      return iconForMimeType(attachment.mimeType ?? getMimeType(attachment.name))
  }
}

// Staged attachments as 64px tiles with a remove badge, matching the
// composer strip of the mobile apps.
export function AttachmentPreviewRow({
  attachments,
  onRemove,
  onImageClick,
  onFileClick,
}: AttachmentPreviewRowProps) {
  const { t } = useTranslation(['attachments'])

  if (attachments.length === 0) {
    return null
  }

  // Get image attachments for index calculation
  const imageAttachments = attachments.filter((att) => att.type === 'image' && att.base64)

  return (
    <div className="order-first w-full flex flex-wrap gap-2 px-3 pt-3 pb-0">
      {attachments.map((attachment) => {
        const isImage = attachment.type === 'image' && !!attachment.base64

        const handleOpen = () => {
          if (isImage) {
            onImageClick(imageAttachments.findIndex((img) => img.id === attachment.id))
          } else if (attachment.type === 'file' && (attachment.content || attachment.base64)) {
            onFileClick(attachment.id)
          } else if (attachment.type === 'webpage') {
            openUrl(attachment.name)
          }
        }

        const isOpenable =
          isImage ||
          attachment.type === 'webpage' ||
          (attachment.type === 'file' && !!(attachment.content || attachment.base64))

        const Icon = tileIcon(attachment)
        const title =
          attachment.size !== undefined
            ? `${attachment.name} (${formatBytes(attachment.size)})`
            : attachment.name

        // Images are square thumbnails; files and links are cards of the same
        // height, so the row lines up and names stay readable.
        const tile = isImage ? (
          <AttachmentThumbnail
            src={attachment.base64}
            alt={attachment.name}
            className="size-16 rounded-lg border"
            icon={<Icon className="size-5" />}
          />
        ) : (
          <div className="flex h-16 w-52 items-center gap-2.5 rounded-lg border bg-muted/40 px-2.5 text-left">
            <AttachmentThumbnail
              alt={attachment.name}
              className="size-10 rounded-md bg-background"
              icon={<Icon className="size-5" />}
            />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-[13px] text-foreground">
                {attachment.type === 'webpage' ? getDomain(attachment.name) : attachment.name}
              </span>
              <span className="truncate text-[11px] text-muted-foreground">
                {attachment.type === 'webpage' ? attachment.name : cardSubtitle(attachment)}
              </span>
            </span>
          </div>
        )

        return (
          <div key={attachment.id} className="group relative" title={title}>
            {isOpenable ? (
              <button
                type="button"
                onClick={handleOpen}
                aria-label={attachment.name}
                className="block cursor-pointer rounded-lg transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {tile}
              </button>
            ) : (
              tile
            )}
            {/* Remove badge sits off the corner and shows on hover or focus */}
            <button
              type="button"
              onClick={() => onRemove(attachment.id)}
              aria-label={t('removeAttachment')}
              className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-foreground text-background opacity-0 shadow-sm ring-2 ring-background transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
