import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion'
import { cn } from '@/lib/utils'

/** Length of the expand/collapse transition. */
export const COLLAPSE_MS = 200

const EASING = 'cubic-bezier(0.2, 0, 0, 1)'

/**
 * Animated expand/collapse for process content. The height animates between
 * 0 and the content's measured height (Web Animations API), then returns to
 * `auto`, so a live group keeps growing freely once open. The measured
 * height changes in one direction only: the CSS grid `0fr -> 1fr` trick
 * made Chrome lay the container out at full content height on some frames,
 * so the transcript height went up and down and the scroll anchor shook the
 * view. Content mounts when opening and unmounts once the collapse has
 * played. Reduced motion (or no WAAPI) switches instantly.
 */
export function AnimatedCollapse({
  open,
  children,
  className,
}: {
  open: boolean
  children: ReactNode
  className?: string
}) {
  const reducedMotion = usePrefersReducedMotion()
  const [mounted, setMounted] = useState(open)
  const mountedRef = useRef(open)
  const ref = useRef<HTMLDivElement>(null)
  const prevOpen = useRef(open)
  const pendingOpen = useRef(false)
  const animation = useRef<Animation | null>(null)
  const fallback = useRef<ReturnType<typeof setTimeout> | null>(null)

  const canAnimate = (el: HTMLElement | null): el is HTMLElement =>
    !!el && !reducedMotion && typeof el.animate === 'function'

  const stop = () => {
    animation.current?.cancel()
    animation.current = null
    if (fallback.current) clearTimeout(fallback.current)
    fallback.current = null
  }

  // Not stop(): cancelling the finished collapse drops its held 0 height,
  // and the content flashed back at full height for the frame before React
  // removed it. The animation goes away with the element.
  const unmount = () => {
    animation.current = null
    if (fallback.current) clearTimeout(fallback.current)
    fallback.current = null
    mountedRef.current = false
    setMounted(false)
  }

  const animateOpen = (el: HTMLElement, from: number) => {
    stop()
    animation.current = el.animate(
      [
        { height: `${from}px`, opacity: from > 0 ? 1 : 0 },
        { height: `${el.scrollHeight}px`, opacity: 1 },
      ],
      { duration: COLLAPSE_MS, easing: EASING }
    )
    animation.current.onfinish = () => {
      animation.current = null
    }
  }

  useLayoutEffect(() => {
    const was = prevOpen.current
    prevOpen.current = open
    if (open === was) return
    const el = ref.current

    if (open) {
      if (!mountedRef.current) {
        // Mount first; the open animation runs once the content is laid out.
        pendingOpen.current = true
        mountedRef.current = true
        setMounted(true)
      } else if (canAnimate(el)) {
        // Reopened mid-collapse: continue from the current height.
        animateOpen(el, el.getBoundingClientRect().height)
      } else {
        stop()
      }
      return
    }

    pendingOpen.current = false
    if (!canAnimate(el)) {
      unmount()
      return
    }
    const from = el.getBoundingClientRect().height
    stop()
    animation.current = el.animate(
      [
        { height: `${from}px`, opacity: 1 },
        { height: '0px', opacity: 0 },
      ],
      { duration: COLLAPSE_MS, easing: EASING, fill: 'forwards' }
    )
    animation.current.onfinish = unmount
    // A throttled or hidden window may never finish the animation.
    fallback.current = setTimeout(unmount, COLLAPSE_MS + 100)
  }, [open])

  useLayoutEffect(() => {
    if (!mounted || !pendingOpen.current) return
    pendingOpen.current = false
    const el = ref.current
    if (canAnimate(el)) animateOpen(el, 0)
  }, [mounted])

  useEffect(() => stop, [])

  if (!mounted) return null
  return (
    <div
      ref={ref}
      data-collapse-state={open ? 'open' : 'closed'}
      // Room for rows that bleed 4px past the edge (hover backgrounds).
      className={cn('-mx-1 overflow-hidden px-1', className)}
    >
      {children}
    </div>
  )
}
