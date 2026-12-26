import { useTranslation } from 'react-i18next'
import { AlertTriangle, CircleSlash, Play, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { FailedTurn as FailedTurnState, RunOutcome } from '@/stores/message/types'
import { ApiErrorPreview } from './api-error-preview'

interface FailedTurnProps {
  failedTurn: FailedTurnState
  /** Retry is unavailable while another generation streams. */
  disabled: boolean
  onRetry: () => void
  onDismiss: () => void
  onShowPreviousReply: () => void
}

/**
 * A turn whose generation ended without a saved reply: send/run failure or
 * a stop before any output. Session-only; rendered after the unanswered
 * user message in place of an assistant row.
 */
export function FailedTurn({
  failedTurn,
  disabled,
  onRetry,
  onDismiss,
  onShowPreviousReply,
}: FailedTurnProps) {
  const { t } = useTranslation(['chat', 'common'])
  const failed = failedTurn.kind === 'failed'

  return (
    <div
      data-failed-turn="true"
      className={`mx-8 my-2 rounded-lg border px-3 py-2.5 space-y-1.5 ${
        failed ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-muted/30'
      }`}
    >
      <div className="flex items-center gap-2">
        {failed ? (
          <AlertTriangle className="h-4 w-4 text-destructive flex-shrink-0" />
        ) : (
          <CircleSlash className="h-4 w-4 text-muted-foreground flex-shrink-0" />
        )}
        <span className={`text-sm font-medium ${failed ? 'text-destructive' : ''}`}>
          {failed ? t('chat:turn.sendFailed') : t('chat:turn.stoppedBeforeResponse')}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {failedTurn.previousReplyId && (
            <Button variant="ghost" size="sm" className="h-7" onClick={onShowPreviousReply}>
              {t('chat:turn.showPreviousReply')}
            </Button>
          )}
          <Button variant="ghost" size="sm" className="h-7" onClick={onDismiss}>
            {t('common:dismiss')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5"
            disabled={disabled}
            onClick={onRetry}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t('common:retry')}
          </Button>
        </div>
      </div>
      {failedTurn.error && <ApiErrorPreview error={failedTurn.error} onDismiss={onDismiss} />}
    </div>
  )
}

interface RunOutcomeFooterProps {
  outcome: RunOutcome
  onRetry: () => void
  /** Continue the reply where it stopped; absent when it cannot be
   * continued now (not the last reply, or a generation is running). */
  onContinue?: () => void
}

/** Status line under a saved reply that kept partial output after a
 * failure, a stop or the output limit. Continue resumes the reply in place;
 * Retry answers the question again from the start. */
export function RunOutcomeFooter({ outcome, onRetry, onContinue }: RunOutcomeFooterProps) {
  const { t } = useTranslation(['chat', 'common'])
  const failed = outcome.kind === 'failed'
  const label =
    outcome.kind === 'failed'
      ? outcome.reason === 'interrupted'
        ? t('chat:turn.interrupted')
        : outcome.reason === 'connection'
          ? t('chat:turn.connectionLost')
          : t('chat:turn.runFailed')
      : outcome.kind === 'limited'
        ? t('chat:turn.runLimited')
        : t('chat:turn.runStopped')
  // A known reason is said in plain words; the transport's error text stays
  // out of the way.
  const detail =
    outcome.reason === 'interrupted'
      ? t('chat:turn.interruptedDetail')
      : outcome.reason === 'connection'
        ? t('chat:turn.connectionLostDetail')
        : null

  return (
    <div data-run-outcome={outcome.kind} className="flex items-center gap-2 mb-2 min-w-0">
      {failed ? (
        <AlertTriangle className="h-3.5 w-3.5 text-destructive flex-shrink-0" />
      ) : (
        <CircleSlash className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
      )}
      <span
        className={`text-xs font-medium shrink-0 ${failed ? 'text-destructive' : 'text-muted-foreground'}`}
      >
        {label}
      </span>
      {detail ? (
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{detail}</span>
      ) : (
        outcome.error && (
          <div className="min-w-0 flex-1">
            <ApiErrorPreview error={outcome.error} />
          </div>
        )
      )}
      <div className="flex items-center gap-1 shrink-0 ml-auto">
        {onContinue && (
          <Button
            variant="outline"
            size="sm"
            className="h-6 gap-1 px-2 text-xs"
            data-run-continue="true"
            onClick={onContinue}
          >
            <Play className="h-3 w-3" />
            {t('chat:turn.continue')}
          </Button>
        )}
        <Button variant="ghost" size="sm" className="h-6 gap-1 px-2 text-xs" onClick={onRetry}>
          <RotateCcw className="h-3 w-3" />
          {t('common:retry')}
        </Button>
      </div>
    </div>
  )
}
