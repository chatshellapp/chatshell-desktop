import { useEffect, useState, type ReactNode } from 'react'
import { invoke, convertFileSrc } from '@tauri-apps/api/core'
import {
  File as FileIconLucide,
  FileText,
  FileType,
  Film,
  Image,
  Sheet,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { logger } from '@/lib/logger'

// Icon by MIME family, the same split the mobile apps use
// (image / pdf / text / data / office / video).
export function iconForMimeType(mimeType: string | undefined): LucideIcon {
  const mime = (mimeType ?? '').toLowerCase()
  if (mime.startsWith('image/')) return Image
  if (mime.startsWith('video/')) return Film
  if (mime === 'application/pdf') return FileType
  if (
    mime === 'text/csv' ||
    mime === 'text/tab-separated-values' ||
    mime.includes('spreadsheet') ||
    mime.includes('ms-excel')
  ) {
    return Sheet
  }
  if (
    mime.startsWith('text/') ||
    mime.includes('json') ||
    mime.includes('xml') ||
    mime.includes('javascript') ||
    mime.includes('markdown')
  ) {
    return FileText
  }
  return FileIconLucide
}

// Resolve a stored attachment path to a webview-loadable URL. Returns null
// while resolving, when no path is given, or when resolution fails.
export function useStoredImageSrc(storagePath: string | undefined): string | null {
  const [resolved, setResolved] = useState<{ path: string; src: string } | null>(null)

  useEffect(() => {
    if (!storagePath) return
    let cancelled = false
    invoke<string>('get_attachment_url', { storagePath })
      .then((fullPath) => {
        if (!cancelled) setResolved({ path: storagePath, src: convertFileSrc(fullPath) })
      })
      .catch((err) => logger.error('Failed to resolve attachment thumbnail:', err))
    return () => {
      cancelled = true
    }
  }, [storagePath])

  return storagePath && resolved?.path === storagePath ? resolved.src : null
}

interface AttachmentThumbnailProps {
  // Image to show; falls back to the icon while absent or if it fails to load
  src?: string | null
  alt: string
  icon: ReactNode
  className?: string
}

// Rounded square tile: an image thumbnail, or an icon on a muted fill.
export function AttachmentThumbnail({ src, alt, icon, className }: AttachmentThumbnailProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showImage = !!src && failedSrc !== src

  return (
    <div
      className={cn(
        'relative flex flex-shrink-0 items-center justify-center overflow-hidden bg-muted text-muted-foreground',
        className
      )}
    >
      {showImage ? (
        <img
          src={src}
          alt={alt}
          className="h-full w-full object-cover"
          draggable={false}
          onError={() => setFailedSrc(src)}
        />
      ) : (
        icon
      )}
    </div>
  )
}
