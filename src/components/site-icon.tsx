import { useEffect } from 'react'
import { IconImage, type ToolIconComponent } from '@/components/icon-image'
import { siteOrigin } from '@/lib/site-icon'
import { useSiteIconStore } from '@/stores/siteIconStore'

/**
 * The icon of the site `url` belongs to, as a `data:` URL once resolved
 * (asked for on first use; resolved and cached per origin by core).
 */
export function useSiteIcon(url: string | null | undefined): string | undefined {
  const origin = url ? siteOrigin(url) : null
  const state = useSiteIconStore((s) => (origin ? s.icons[origin] : undefined))
  const requestIcon = useSiteIconStore((s) => s.requestIcon)
  useEffect(() => {
    if (origin) requestIcon(origin)
  }, [origin, requestIcon])
  return state && state !== 'loading' && state !== 'none' ? state : undefined
}

interface SiteIconProps {
  url: string | null | undefined
  /** Shown until the icon has loaded, and when the site has none. */
  fallback: ToolIconComponent
  className?: string
}

/** A site's icon, the fallback glyph until it has loaded. */
export function SiteIcon({ url, fallback: Fallback, className }: SiteIconProps) {
  const dataUrl = useSiteIcon(url)
  return dataUrl ? (
    // Keyed by URL so a new icon gets a fresh decode-failure state.
    <IconImage key={dataUrl} url={dataUrl} fallback={Fallback} className={className} />
  ) : (
    <Fallback className={className} aria-hidden="true" />
  )
}

// One component per (fallback, origin), so a re-render keeps the same
// element type (no remount, no image flicker).
const siteIconComponents = new Map<ToolIconComponent, Map<string, ToolIconComponent>>()

/** A tool-icon component showing the site's icon, the fallback until loaded. */
export function siteIconComponent(url: string, fallback: ToolIconComponent): ToolIconComponent {
  const origin = siteOrigin(url) ?? url
  let byOrigin = siteIconComponents.get(fallback)
  if (!byOrigin) {
    byOrigin = new Map()
    siteIconComponents.set(fallback, byOrigin)
  }
  let component = byOrigin.get(origin)
  if (!component) {
    const SiteToolIcon: ToolIconComponent = ({ className }) => (
      <SiteIcon url={origin} fallback={fallback} className={className} />
    )
    SiteToolIcon.displayName = 'SiteToolIcon'
    component = SiteToolIcon
    byOrigin.set(origin, component)
  }
  return component
}
