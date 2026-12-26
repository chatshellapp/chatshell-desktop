import { useTranslation } from 'react-i18next'
import { Globe, Plug, X } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { formatBytes } from '@/lib/utils'
import {
  AttachmentThumbnail,
  iconForMimeType,
} from '@/components/attachment-preview/attachment-thumbnail'
import { type Attachment, getMimeType } from './types'

interface AttachmentPreviewRowProps {
  attachments: Attachment[]
  onRemove: (id: string) => void
  onImageClick: (imageIndex: number) => void
  onFileClick: (fileId: string) => void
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

        const tile = (
          <AttachmentThumbnail
            src={isImage ? attachment.base64 : null}
            alt={attachment.name}
            className="size-16 rounded-lg"
            icon={
              <span className="flex w-full flex-col items-center gap-1 px-1">
                <Icon className="size-5" />
                <span className="line-clamp-2 w-full break-all text-center text-[9px] leading-tight">
                  {attachment.name}
                </span>
              </span>
            }
          />
        )

        return (
          <div key={attachment.id} className="group relative" title={title}>
            {isOpenable ? (
              <button
                type="button"
                onClick={handleOpen}
                aria-label={attachment.name}
                className="block cursor-pointer rounded-lg transition-opacity hover:opacity-85"
              >
                {tile}
              </button>
            ) : (
              tile
            )}
            <button
              type="button"
              onClick={() => onRemove(attachment.id)}
              aria-label={t('removeAttachment')}
              className="absolute right-1 top-1 flex size-[18px] items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80"
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
