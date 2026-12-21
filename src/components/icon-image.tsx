import { useState, type ComponentType } from 'react'
import { cn } from '@/lib/utils'

/** Anything rendered as a tool's glyph: a Lucide icon or a fetched image. */
export type ToolIconComponent = ComponentType<{
  className?: string
  'aria-hidden'?: boolean | 'true' | 'false'
}>

interface IconImageProps {
  /** A `data:` URL resolved by the backend. */
  url: string
  /** Shown instead when the image fails to decode. */
  fallback: ToolIconComponent
  className?: string
}

/** A resolved icon image (MCP server or site); the fallback glyph if it fails to decode. */
export function IconImage({ url, fallback: Fallback, className }: IconImageProps) {
  const [failed, setFailed] = useState(false)
  if (failed) return <Fallback className={className} aria-hidden="true" />
  return (
    <img
      src={url}
      alt=""
      aria-hidden="true"
      draggable={false}
      onError={() => setFailed(true)}
      className={cn(className, 'object-contain rounded-[2px]')}
    />
  )
}
