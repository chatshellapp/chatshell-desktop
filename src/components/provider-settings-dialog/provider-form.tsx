'use client'

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import { Eye, EyeOff, Loader2, AlertTriangle, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import type { LLMProvider, ModelItem } from './types'
import { isCustomProvider } from './types'
import {
  isSupportedFetchProvider,
  requiresApiKey,
  requiresSignIn,
  resolveProviderType,
} from './constants'
import { listProviderModels } from './listProviderModels'
import { ProviderSignIn } from './provider-sign-in'

/**
 * `needsModel`: no model to test with and the provider cannot list its models.
 * `listUnavailable`: no model to test with and the endpoint has no model list.
 */
type CheckStatus = 'idle' | 'checking' | 'success' | 'failed' | 'needsModel' | 'listUnavailable'

interface CheckApiResult {
  success: boolean
  latency_ms: number
  error: string | null
}

/**
 * Whether a model-list failure means the endpoint has no `/models` route
 * (HTTP 404) rather than a bad key or an unreachable server. rig reports
 * `status 404`; the OpenRouter and Ollama paths report `[HTTP 404]`.
 */
function isModelListMissing(error: string): boolean {
  return /\b(?:status|HTTP) 404\b/.test(error)
}

/** The model the API check sends "hi" to: the last model in the list. */
function getTestModelId(models: ModelItem[]): string | null {
  return models.length > 0 ? models[models.length - 1].modelId : null
}

interface ProviderFormProps {
  apiKey: string
  onApiKeyChange: (key: string) => void
  showApiKey: boolean
  onShowApiKeyChange: (show: boolean) => void
  apiBaseUrl: string
  onApiBaseUrlChange: (url: string) => void
  selectedProvider: LLMProvider
  providerName: string
  onProviderNameChange: (name: string) => void
  apiStyle: string
  onApiStyleChange: (style: string) => void
  compatibilityType: string
  onCompatibilityTypeChange: (type: string) => void
  models: ModelItem[]
  /** Reports a stored sign-in for sign-in providers (ChatGPT, Copilot). */
  onSignedInChange?: (signedIn: boolean) => void
  /** Opens the fetch-models dialog; offered after a model-less check succeeds. */
  onAddModels?: () => void
}

export function ProviderForm({
  apiKey,
  onApiKeyChange,
  showApiKey,
  onShowApiKeyChange,
  apiBaseUrl,
  onApiBaseUrlChange,
  selectedProvider,
  providerName,
  onProviderNameChange,
  apiStyle,
  onApiStyleChange,
  compatibilityType,
  onCompatibilityTypeChange,
  models,
  onSignedInChange,
  onAddModels,
}: ProviderFormProps) {
  const { t } = useTranslation('providers')
  const isCustom = isCustomProvider(selectedProvider)
  const providerType = isCustom
    ? resolveProviderType('custom', compatibilityType)
    : selectedProvider.id
  const signIn = requiresSignIn(providerType)
  const keyRequired = requiresApiKey(providerType)

  const [checkStatus, setCheckStatus] = React.useState<CheckStatus>('idle')
  const [checkError, setCheckError] = React.useState<string | null>(null)
  const [checkLatency, setCheckLatency] = React.useState<number | null>(null)
  // Set when the check listed the provider's models instead of chatting.
  const [checkModelCount, setCheckModelCount] = React.useState<number | null>(null)
  const resetTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  // Bumped on every reset, so a check that finishes after the input changed
  // does not report a result for settings that are no longer shown.
  const checkRunRef = React.useRef(0)

  // A result only describes the settings it was run with: clear it when they change.
  React.useEffect(() => {
    checkRunRef.current += 1
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    setCheckStatus('idle')
    setCheckError(null)
    setCheckLatency(null)
    setCheckModelCount(null)
  }, [selectedProvider.id, providerType, apiKey, apiBaseUrl, apiStyle])

  const hasModels = models.length > 0
  React.useEffect(() => {
    if (hasModels) {
      setCheckStatus((status) =>
        status === 'needsModel' || status === 'listUnavailable' ? 'idle' : status
      )
    }
  }, [hasModels])

  React.useEffect(() => {
    return () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    }
  }, [])

  const handleCheckApi = React.useCallback(async () => {
    const testModelId = getTestModelId(models)
    // Without a model there is nothing to chat with; listing the provider's
    // models still proves the key and endpoint work.
    const listInstead = !testModelId
    if (listInstead && !isSupportedFetchProvider(providerType)) {
      setCheckStatus('needsModel')
      setCheckError(null)
      setCheckLatency(null)
      setCheckModelCount(null)
      return
    }

    setCheckStatus('checking')
    setCheckError(null)
    setCheckLatency(null)
    setCheckModelCount(null)

    if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    const run = ++checkRunRef.current
    const isStale = () => run !== checkRunRef.current

    try {
      if (listInstead) {
        const start = performance.now()
        let listed
        try {
          listed = await listProviderModels({
            providerType,
            providerName: selectedProvider.name,
            apiKey: signIn ? '' : apiKey,
            apiBaseUrl: signIn ? '' : apiBaseUrl,
            apiStyle,
          })
        } catch (e) {
          if (isStale()) return
          const message = e instanceof Error ? e.message : String(e)
          if (isModelListMissing(message)) {
            setCheckStatus('listUnavailable')
            return
          }
          throw e
        }
        if (isStale()) return
        setCheckStatus('success')
        setCheckLatency(Math.round(performance.now() - start))
        setCheckModelCount(listed.length)
        // No auto-reset: the result carries the "Add models" next step.
        return
      }

      const result = await invoke<CheckApiResult>('check_provider_api', {
        providerType,
        modelId: testModelId,
        apiKey: signIn ? null : apiKey || null,
        baseUrl: signIn ? null : apiBaseUrl || null,
        apiStyle: isCustom && compatibilityType === 'openai' ? apiStyle : null,
      })
      if (isStale()) return

      if (result.success) {
        setCheckStatus('success')
        setCheckLatency(result.latency_ms)
        resetTimerRef.current = setTimeout(() => {
          setCheckStatus('idle')
          setCheckLatency(null)
        }, 5000)
      } else {
        setCheckStatus('failed')
        setCheckError(result.error || 'Connection failed')
      }
    } catch (e) {
      if (isStale()) return
      setCheckStatus('failed')
      setCheckError(e instanceof Error ? e.message : String(e))
    }
  }, [
    providerType,
    isCustom,
    compatibilityType,
    signIn,
    selectedProvider.name,
    apiKey,
    apiBaseUrl,
    apiStyle,
    models,
  ])

  return (
    <div className="space-y-4">
      {isCustom && (
        <>
          <div className="space-y-2">
            <Label htmlFor="provider-name">{t('providerName')}</Label>
            <Input
              id="provider-name"
              type="text"
              placeholder={t('customProviderPlaceholder')}
              value={providerName}
              onChange={(e) => onProviderNameChange(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label>{t('apiCompatibility')}</Label>
            <RadioGroup
              value={compatibilityType}
              onValueChange={onCompatibilityTypeChange}
              className="flex gap-4"
            >
              <div className="flex items-center gap-2">
                <RadioGroupItem value="openai" id="compat-openai" />
                <Label htmlFor="compat-openai" className="font-normal cursor-pointer">
                  {t('openaiCompatible')}
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="anthropic" id="compat-anthropic" />
                <Label htmlFor="compat-anthropic" className="font-normal cursor-pointer">
                  {t('anthropicCompatible')}
                </Label>
              </div>
            </RadioGroup>
          </div>

          {compatibilityType === 'openai' && (
            <div className="space-y-2">
              <Label>{t('apiStyle')}</Label>
              <RadioGroup value={apiStyle} onValueChange={onApiStyleChange} className="flex gap-4">
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="chat_completions" id="api-style-cc" />
                  <Label htmlFor="api-style-cc" className="font-normal cursor-pointer">
                    {t('chatCompletionsApi')}
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="responses" id="api-style-resp" />
                  <Label htmlFor="api-style-resp" className="font-normal cursor-pointer">
                    {t('responsesApi')}
                  </Label>
                </div>
              </RadioGroup>
              <p className="text-xs text-muted-foreground">{t('apiStyleDescription')}</p>
            </div>
          )}
        </>
      )}

      <div className="space-y-2">
        <Label htmlFor={signIn ? undefined : 'api-key'}>
          {signIn ? t('account') : t('apiKey')}
        </Label>
        <div className={signIn ? 'flex flex-wrap items-start gap-2' : 'flex gap-2'}>
          {signIn ? (
            // Sized by its content, so a wide sign-in card wraps Test Connection to
            // the next line instead of squeezing the card.
            <div className="min-w-0 flex-auto">
              <ProviderSignIn
                providerType={providerType}
                providerName={selectedProvider.name}
                onSignedInChange={onSignedInChange}
              />
            </div>
          ) : (
            <div className="relative flex-1">
              <Input
                id="api-key"
                type={showApiKey ? 'text' : 'password'}
                placeholder={t('apiKeyPlaceholder')}
                value={apiKey}
                onChange={(e) => onApiKeyChange(e.target.value)}
                className="pr-10"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute right-0 top-0 h-full px-3 hover:bg-transparent"
                onClick={() => onShowApiKeyChange(!showApiKey)}
              >
                {showApiKey ? (
                  <EyeOff className="size-4 text-muted-foreground" />
                ) : (
                  <Eye className="size-4 text-muted-foreground" />
                )}
              </Button>
            </div>
          )}
          {/* Always an action; the outcome is reported in the text below. */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 shrink-0"
            onClick={handleCheckApi}
            disabled={checkStatus === 'checking' || (keyRequired && !apiKey)}
          >
            {checkStatus === 'checking' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : checkStatus === 'failed' ? (
              <>
                <RotateCw className="size-4" />
                {t('common:retry')}
              </>
            ) : (
              t('testConnection')
            )}
          </Button>
        </div>
        {checkStatus === 'failed' && checkError && (
          <div className="text-xs text-destructive space-y-1">
            <p className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="size-3.5 shrink-0" />
              {t('connectionFailed')}
            </p>
            <div className="px-2 py-1.5 bg-destructive/5 rounded max-h-24 overflow-y-auto">
              <p className="font-mono text-destructive/80 whitespace-pre-wrap break-words">
                {checkError}
              </p>
            </div>
          </div>
        )}
        {checkStatus === 'success' && checkModelCount === null && (
          <p className="text-xs text-success">
            {checkLatency != null
              ? t('connectionSuccessfulLatency', { ms: checkLatency })
              : t('connectionSuccessful')}
          </p>
        )}
        {checkStatus === 'success' && checkModelCount !== null && (
          <p className="text-xs text-success">
            {t('connectionSuccessfulModelCount', { count: checkModelCount })}
            {onAddModels && !hasModels && checkModelCount > 0 && (
              <>
                {' '}
                <button
                  type="button"
                  className="font-medium underline underline-offset-2 hover:opacity-80"
                  onClick={onAddModels}
                >
                  {t('addModelsFromList')}
                </button>
              </>
            )}
          </p>
        )}
        {checkStatus === 'listUnavailable' && (
          // Amber, not red: a 404 may only mean the endpoint has no model list.
          <p className="flex gap-1.5 text-xs text-warning">
            <AlertTriangle className="mt-px size-3.5 shrink-0" />
            {t('modelListUnavailable')}
          </p>
        )}
        {checkStatus === 'needsModel' && (
          <p className="text-xs text-muted-foreground">{t('addModelToTestConnection')}</p>
        )}
        {(checkStatus === 'idle' || checkStatus === 'checking') && (
          <p className="text-xs text-muted-foreground">
            {signIn ? t('signInStoredInKeychain') : t('yourApiKeyWillBeStored')}
          </p>
        )}
      </div>

      {!signIn && (
        <div className="space-y-2">
          <Label htmlFor="api-base-url">
            {t('apiBaseUrl')}
            {isCustom && <span className="text-destructive ml-0.5">*</span>}
          </Label>
          <Input
            id="api-base-url"
            type="url"
            placeholder="https://api.example.com/v1"
            value={apiBaseUrl}
            onChange={(e) => onApiBaseUrlChange(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {isCustom ? (
              t('apiBaseUrlRequired')
            ) : (
              <>
                {t('apiBaseUrlOptional')}
                {apiBaseUrl !== selectedProvider.baseUrl && (
                  <>
                    {' · '}
                    <button
                      type="button"
                      className="text-primary hover:underline"
                      onClick={() => onApiBaseUrlChange(selectedProvider.baseUrl)}
                    >
                      {t('restoreDefault')}
                    </button>
                  </>
                )}
              </>
            )}
          </p>
        </div>
      )}
    </div>
  )
}
