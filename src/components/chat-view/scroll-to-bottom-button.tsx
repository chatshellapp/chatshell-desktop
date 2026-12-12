import { ArrowDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ProcessRing } from './ProcessRing'

interface ScrollToBottomButtonProps {
  isVisible: boolean
  /** A reply is generating: the ring runs (design §4.12). */
  isRunning: boolean
  /** The running turn's header spinner is in view: it already shows the
   * progress, so the ring fades out meanwhile. */
  isProgressInView?: boolean
  /** Dot for "something failed there". */
  hasBadge: boolean
  inputAreaHeight: number
  buttonLeft: string | number
  onScrollToBottom: () => void
}

/** Jump-to-latest button, shown while the end of the transcript is out of
 * view. Jumping scrolls once; it does not start following the stream. While
 * a reply generates, an indeterminate ring in the morph spinner's colors
 * says the turn is still working; it stops with the run and is static under
 * reduced motion. */
export function ScrollToBottomButton({
  isVisible,
  isRunning,
  isProgressInView = false,
  hasBadge,
  inputAreaHeight,
  buttonLeft,
  onScrollToBottom,
}: ScrollToBottomButtonProps) {
  const { t } = useTranslation('chat')
  const label = isRunning ? `${t('jumpToLatest')}, ${t('process.generating')}` : t('jumpToLatest')
  return (
    <div
      className={`fixed z-20 pointer-events-none transition-opacity duration-150 ease-in-out ${
        isVisible ? 'opacity-100' : 'opacity-0'
      }`}
      style={{
        bottom: `${inputAreaHeight + 16}px`,
        left: typeof buttonLeft === 'number' ? `${buttonLeft}px` : buttonLeft,
        transform: 'translateX(-50%)',
      }}
    >
      <button
        onClick={onScrollToBottom}
        aria-label={label}
        title={t('jumpToLatest')}
        tabIndex={isVisible ? 0 : -1}
        className={`relative flex h-8 w-8 items-center justify-center rounded-full bg-muted text-muted-foreground shadow-sm hover:bg-muted/90 transition-colors ${
          isVisible ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        {/* Mounted for the whole run, not only while the button shows:
            remounting on every show restarted its color cycle. The button's
            fade hides it with the button; while the header spinner is in
            view it fades out, so one progress indicator shows at a time. */}
        {isRunning && (
          <ProcessRing
            className={`absolute -inset-0.5 transition-opacity duration-200 ${
              isProgressInView ? 'opacity-0' : 'opacity-100'
            }`}
          />
        )}
        <ArrowDown className="h-4 w-4" />
        {hasBadge && (
          <span
            data-testid="jump-badge"
            className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-destructive"
          />
        )}
      </button>
    </div>
  )
}
