'use client'

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { openUrl } from '@tauri-apps/plugin-opener'
import { Check, ExternalLink, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ProviderSignInPrompt } from '@/types/generated/ProviderSignInPrompt'
import { logger } from '@/lib/logger'

/** Matches `SIGN_IN_PROMPT_EVENT` in src-tauri/src/commands/provider_catalog.rs. */
const SIGN_IN_PROMPT_EVENT = 'provider-sign-in-prompt'

type SignInState = 'unknown' | 'signedOut' | 'signingIn' | 'signedIn'

interface ProviderSignInProps {
  providerType: string
  providerName: string
  /** Reports whether a sign-in is stored, so the form can enable Save. */
  onSignedInChange?: (signedIn: boolean) => void
}

/**
 * Sign-in for providers used through an account (ChatGPT, GitHub Copilot).
 * The core runs the OAuth flow and stores the tokens in the OS keychain;
 * this opens the page it names and shows the code to enter there.
 */
export function ProviderSignIn({
  providerType,
  providerName,
  onSignedInChange,
}: ProviderSignInProps) {
  const { t } = useTranslation('providers')
  const [state, setState] = React.useState<SignInState>('unknown')
  const [prompt, setPrompt] = React.useState<ProviderSignInPrompt | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  const report = React.useCallback(
    (next: SignInState) => {
      setState(next)
      if (next === 'signedIn' || next === 'signedOut') onSignedInChange?.(next === 'signedIn')
    },
    [onSignedInChange]
  )

  React.useEffect(() => {
    let current = true
    setPrompt(null)
    setError(null)
    setState('unknown')
    invoke<boolean>('provider_sign_in_status', { providerType })
      .then((signedIn) => {
        if (current) report(signedIn ? 'signedIn' : 'signedOut')
      })
      .catch((e) => {
        logger.error('Failed to read provider sign-in status:', e)
        if (current) report('signedOut')
      })
    return () => {
      current = false
    }
  }, [providerType, report])

  // A sign-in left waiting when the form closes or switches provider stops.
  React.useEffect(() => {
    return () => {
      void invoke('cancel_provider_sign_in')
    }
  }, [providerType])

  const handleSignIn = React.useCallback(async () => {
    setError(null)
    setPrompt(null)
    setState('signingIn')
    const unlisten = await listen<ProviderSignInPrompt>(SIGN_IN_PROMPT_EVENT, (event) => {
      if (event.payload.provider_type !== providerType) return
      setPrompt(event.payload)
      void openUrl(event.payload.url)
    })
    try {
      await invoke('sign_in_provider', { providerType })
      report('signedIn')
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      logger.error('Provider sign-in failed:', message)
      setError(message)
      report('signedOut')
    } finally {
      unlisten()
      setPrompt(null)
    }
  }, [providerType, report])

  const handleCancel = React.useCallback(() => {
    void invoke('cancel_provider_sign_in')
  }, [])

  const handleSignOut = React.useCallback(async () => {
    setError(null)
    try {
      await invoke('sign_out_provider', { providerType })
      report('signedOut')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [providerType, report])

  if (state === 'unknown') {
    return (
      <div className="flex h-9 items-center">
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {state === 'signedIn' && (
        <div className="flex h-9 items-center gap-3">
          <span className="flex items-center gap-1.5 text-sm">
            <Check className="size-4 text-success" />
            {t('signedInTo', { name: providerName })}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={handleSignOut}>
            {t('signOut')}
          </Button>
        </div>
      )}

      {state === 'signedOut' && (
        <Button type="button" size="sm" className="h-9" onClick={handleSignIn}>
          {t('signInTo', { name: providerName })}
        </Button>
      )}

      {state === 'signingIn' && (
        <div className="space-y-2 rounded-md border p-3">
          <div className="flex items-start gap-2 text-sm">
            <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" />
            <span className="min-w-0">{t('signInWaiting')}</span>
          </div>
          {prompt?.user_code && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">{t('signInEnterCode')}</p>
              <p className="select-all font-mono text-lg tracking-widest">{prompt.user_code}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {prompt && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void openUrl(prompt.url)}
              >
                <ExternalLink className="size-4 mr-1" />
                {t('signInOpenPage')}
              </Button>
            )}
            <Button type="button" variant="ghost" size="sm" onClick={handleCancel}>
              {t('common:cancel')}
            </Button>
          </div>
        </div>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
