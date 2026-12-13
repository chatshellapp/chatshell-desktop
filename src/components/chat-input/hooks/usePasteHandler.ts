import { useCallback } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { logger } from '@/lib/logger'
import {
  type Attachment,
  getMimeType,
  getImageMimeType,
  getFileType,
  isBinaryDocument,
  readFileAsBase64,
} from '../types'
import { extractPdfTextFromFile, isPdfFile } from '../pdf-text'
import {
  checkSize,
  imageAttachment,
  notifyIfScanned,
  reportRejected,
  type RejectedFile,
} from '../attachment-ingest'

export interface UsePasteHandlerReturn {
  handlePaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => Promise<void>
}

export function usePasteHandler(
  attachments: Attachment[],
  setAttachments: React.Dispatch<React.SetStateAction<Attachment[]>>,
  visionDisabled: boolean
): UsePasteHandlerReturn {
  const { t } = useTranslation('messages')
  const pasteNativeClipboardImage = useCallback(async () => {
    let base64: string | null
    try {
      base64 = await invoke<string | null>('read_clipboard_image')
    } catch (error) {
      logger.error('Failed to read clipboard image', error)
      toast.error(t('failedToReadImage', { file: t('clipboardImage') }))
      return
    }
    if (!base64) return

    if (visionDisabled) {
      toast.warning(t('imageNotSupportedByModel'), {
        description: t('imagesSkipped', { count: 1 }),
      })
      return
    }

    const fileName = `clipboard-${Date.now()}.png`
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    const tooLarge = checkSize(fileName, bytes.length, 'image')
    if (tooLarge) {
      reportRejected(t, [tooLarge])
      return
    }
    try {
      const newAttachment = await imageAttachment(fileName, bytes, 'image/png')
      setAttachments((prev) => [...prev, newAttachment])
    } catch (error) {
      logger.error('Failed to read pasted clipboard image', error)
      toast.error(t('failedToReadImage', { file: t('clipboardImage') }))
    }
  }, [setAttachments, visionDisabled, t])

  const handlePaste = useCallback(
    async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const clipboardData = e.clipboardData
      const files = Array.from(clipboardData.files)

      // Handle file paste (documents and images from clipboard)
      if (files.length > 0) {
        e.preventDefault() // Prevent default text paste when handling files

        const rejected: RejectedFile[] = []
        const documentsToProcess: File[] = []
        const imagesToProcess: File[] = []

        // Categorize files
        for (const file of files) {
          // For clipboard images without extension (e.g., screenshots), check mime type
          const fileType = file.type.startsWith('image/')
            ? 'image'
            : file.type === 'application/pdf'
              ? 'document'
              : getFileType(file.name)
          if (fileType === 'unsupported') {
            rejected.push({ name: file.name || file.type, reason: 'unsupported' })
            continue
          }
          const tooLarge = checkSize(file.name || file.type, file.size, fileType)
          if (tooLarge) {
            rejected.push(tooLarge)
          } else if (fileType === 'document') {
            documentsToProcess.push(file)
          } else {
            imagesToProcess.push(file)
          }
        }

        if (visionDisabled && imagesToProcess.length > 0) {
          toast.warning(t('imageNotSupportedByModel'), {
            description: t('imagesSkipped', { count: imagesToProcess.length }),
          })
          imagesToProcess.length = 0
        }

        reportRejected(t, rejected)

        // Process documents
        for (const file of documentsToProcess) {
          const fileName =
            file.name ||
            (file.type === 'application/pdf'
              ? `clipboard-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`
              : 'file')
          try {
            const mimeType = getMimeType(fileName)
            const binary = isBinaryDocument(fileName)
            const pdf = isPdfFile(fileName, mimeType)
            const content = binary
              ? ''
              : pdf
                ? await extractPdfTextFromFile(file)
                : await file.text()
            // PDFs keep their original bytes next to the text layer.
            const base64 = binary || pdf ? await readFileAsBase64(file) : undefined
            if (pdf) notifyIfScanned(t, fileName, content)
            const newAttachment: Attachment = {
              id: `file-${Date.now()}-${Math.random().toString(36).slice(2)}`,
              type: 'file',
              name: fileName,
              content,
              base64,
              mimeType,
              size: file.size,
            }
            setAttachments((prev) => [...prev, newAttachment])
          } catch (error) {
            logger.error(`Failed to read pasted file: ${fileName}`, error)
            toast.error(t('failedToReadFile', { file: fileName }), {
              description: error instanceof Error ? error.message : String(error),
            })
          }
        }

        // Process images
        for (const file of imagesToProcess) {
          try {
            const bytes = new Uint8Array(await file.arrayBuffer())

            // Generate filename for clipboard images without name
            let fileName = file.name
            if (!fileName || fileName === 'image.png' || fileName === 'blob') {
              const ext = file.type.split('/')[1] || 'png'
              fileName = `clipboard-${Date.now()}.${ext}`
            }

            const mimeType = file.type || getImageMimeType(fileName)

            const newAttachment = await imageAttachment(fileName, bytes, mimeType)
            setAttachments((prev) => [...prev, newAttachment])
          } catch (error) {
            logger.error(`Failed to read pasted image: ${file.name}`, error)
            toast.error(t('failedToReadImage', { file: file.name || t('clipboardImage') }))
          }
        }

        return // Don't process as text if we handled files
      }

      // WebKitGTK (Linux) delivers no files for clipboard images, so a
      // paste without files and without text may still hold an image:
      // read it through the native clipboard instead.
      if (clipboardData.getData('text/plain') !== '') return
      e.preventDefault()
      await pasteNativeClipboardImage()
    },
    [attachments, setAttachments, visionDisabled, t, pasteNativeClipboardImage]
  )

  return { handlePaste }
}
