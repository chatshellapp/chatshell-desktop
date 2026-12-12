import { useState } from 'react'
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion'
import { cn } from '@/lib/utils'

// The morph spinner's colors and color timing (components/ui/morph-spinner),
// so the ring changes color exactly the way the spinner does.
const CYAN = '#00E5FF'
const PINK = '#FF4081'
const PURPLE = '#E040FB'
const COLOR_VALUES = `${CYAN};${PINK};${PURPLE};${CYAN}`
const COLOR_MS = 3600
const COLOR_DURATION = `${COLOR_MS / 1000}s`
const TURN_MS = 1333
const COLOR_SPLINES = '0.45 0.05 0.55 0.95; 0.45 0.05 0.55 0.95; 0.45 0.05 0.55 0.95'
const COLOR_TIMES = '0; 0.33; 0.66; 1'

const SIZE = 36
const RADIUS = 17
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
/** Share of the circle the leading arc covers. */
const ARC = 0.28

/**
 * SMIL time starts when an <svg> is inserted, so a freshly mounted ring would
 * restart the cycle at cyan. A negative begin offset taken from the wall
 * clock puts every ring (and every remount) at the same point of a shared
 * cycle instead.
 */
function phaseBegin(periodMs: number, now: number): string {
  return `-${((now % periodMs) / 1000).toFixed(3)}s`
}

function ColorAnimation({ begin }: { begin: string }) {
  return (
    <animate
      begin={begin}
      attributeName="stroke"
      values={COLOR_VALUES}
      dur={COLOR_DURATION}
      repeatCount="indefinite"
      calcMode="spline"
      keySplines={COLOR_SPLINES}
      keyTimes={COLOR_TIMES}
    />
  )
}

/**
 * Indeterminate progress ring for the jump-to-latest button (design §4.12):
 * a leading arc over a faint full track, turning once per 1333ms, both
 * cycling cyan -> pink -> purple on the morph spinner's timing. SVG SMIL
 * like the spinner itself: animating CSS `color` under a `currentColor`
 * gradient did not repaint reliably in WebKit. Reduced motion: a static
 * cyan arc.
 */
export function ProcessRing({ className }: { className?: string }) {
  const reducedMotion = usePrefersReducedMotion()
  const [mountedAt] = useState(() => Date.now())
  const colorBegin = phaseBegin(COLOR_MS, mountedAt)
  return (
    <svg
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      className={cn('pointer-events-none', className)}
      aria-hidden="true"
      data-testid="jump-ring"
    >
      <circle
        cx={SIZE / 2}
        cy={SIZE / 2}
        r={RADIUS}
        fill="none"
        strokeWidth={2}
        stroke={CYAN}
        opacity={0.22}
      >
        {!reducedMotion && <ColorAnimation begin={colorBegin} />}
      </circle>
      <circle
        cx={SIZE / 2}
        cy={SIZE / 2}
        r={RADIUS}
        fill="none"
        strokeWidth={2}
        strokeLinecap="round"
        stroke={CYAN}
        strokeDasharray={`${CIRCUMFERENCE * ARC} ${CIRCUMFERENCE}`}
        transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
      >
        {!reducedMotion && <ColorAnimation begin={colorBegin} />}
        {!reducedMotion && (
          <animateTransform
            begin={phaseBegin(TURN_MS, mountedAt)}
            attributeName="transform"
            type="rotate"
            from={`-90 ${SIZE / 2} ${SIZE / 2}`}
            to={`270 ${SIZE / 2} ${SIZE / 2}`}
            dur={`${TURN_MS / 1000}s`}
            repeatCount="indefinite"
          />
        )}
      </circle>
    </svg>
  )
}
