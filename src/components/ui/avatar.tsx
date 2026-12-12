'use client'

import * as React from 'react'
import * as AvatarPrimitive from '@radix-ui/react-avatar'

import { cn } from '@/lib/utils'

function Avatar({ className, ...props }: React.ComponentProps<typeof AvatarPrimitive.Root>) {
  return (
    <AvatarPrimitive.Root
      data-slot="avatar"
      className={cn('relative flex size-8 shrink-0 overflow-hidden rounded-full', className)}
      {...props}
    />
  )
}

/** Sources that have loaded in this session. */
const loadedSources = new Set<string>()

/**
 * Radix shows an image only after a fresh `Image()` fires `load`, so every
 * remount (a streamed reply becoming its saved row, a list re-keying) showed
 * the fallback for a moment even for a cached logo. A source that already
 * loaded renders directly, and the fallback beside it stays hidden.
 */
function AvatarImage({
  className,
  src,
  onLoadingStatusChange,
  ...props
}: React.ComponentProps<typeof AvatarPrimitive.Image>) {
  if (src && loadedSources.has(src)) {
    return (
      <img
        data-slot="avatar-image"
        data-avatar-loaded=""
        src={src}
        className={cn('aspect-square size-full', className)}
        onError={() => loadedSources.delete(src)}
        {...props}
      />
    )
  }
  return (
    <AvatarPrimitive.Image
      data-slot="avatar-image"
      src={src}
      className={cn('aspect-square size-full', className)}
      onLoadingStatusChange={(status) => {
        if (status === 'loaded' && src) loadedSources.add(src)
        onLoadingStatusChange?.(status)
      }}
      {...props}
    />
  )
}

function AvatarFallback({
  className,
  ...props
}: React.ComponentProps<typeof AvatarPrimitive.Fallback>) {
  return (
    <AvatarPrimitive.Fallback
      data-slot="avatar-fallback"
      className={cn(
        'bg-muted flex size-full items-center justify-center rounded-full',
        '[[data-slot=avatar]:has(>[data-avatar-loaded])_&]:hidden',
        className
      )}
      {...props}
    />
  )
}

export { Avatar, AvatarImage, AvatarFallback }
