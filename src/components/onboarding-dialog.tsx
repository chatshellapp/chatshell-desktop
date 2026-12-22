import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Bot, BotIcon, Loader2, RefreshCw } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useOnboardingStore } from '@/stores/onboardingStore'
import { useModelStore } from '@/stores/modelStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useSyncSetupStore } from '@/stores/syncSetupStore'
import { ProviderSettingsDialog } from '@/components/provider-settings-dialog'
import { ProviderLogo } from '@/components/provider-settings-dialog/provider-logo'
import { SyncOnboardingCard } from '@/components/sync/sync-onboarding-card'
import type { Model, Provider } from '@/types'

/** Provider types the DB seed adds by itself when their local server runs
 * (Ollama always; LM Studio and llama.cpp while onboarding is open), in
 * the order onboarding shows them, whatever order the rows were created in. */
const AUTO_DETECTED_LOCAL_PROVIDER_TYPES = ['ollama', 'lmstudio', 'llamacpp']

/** The auto-detected local providers, in display order. */
function localProvidersOf(providers: Provider[]): Provider[] {
  return providers
    .filter((p) => AUTO_DETECTED_LOCAL_PROVIDER_TYPES.includes(p.provider_type))
    .sort(
      (a, b) =>
        AUTO_DETECTED_LOCAL_PROVIDER_TYPES.indexOf(a.provider_type) -
        AUTO_DETECTED_LOCAL_PROVIDER_TYPES.indexOf(b.provider_type)
    )
}

/** Active models served by an auto-detected local provider. */
function localModelsOf(activeModels: Model[], providers: Provider[]): Model[] {
  const ids = new Set(localProvidersOf(providers).map((p) => p.id))
  return activeModels.filter((m) => ids.has(m.provider_id))
}

export function OnboardingDialog() {
  const { t, i18n } = useTranslation('onboarding')
  const { step, isDialogOpen, setStep, setDialogOpen } = useOnboardingStore()

  const {
    models,
    providers,
    loadAll: loadModelsAndProviders,
    detectLocalModelServers,
  } = useModelStore()
  const { saveSetting, getSetting } = useSettingsStore()

  const [providerDialogOpen, setProviderDialogOpen] = useState(false)
  const [rechecking, setRechecking] = useState(false)
  const [nothingFound, setNothingFound] = useState(false)

  // Get active (non-deleted) models
  const activeModels = useMemo(() => models.filter((m) => !m.is_deleted), [models])
  // Models belonging to the auto-seeded local providers: the DB seed
  // detects a running Ollama, LM Studio or llama.cpp server at startup and
  // imports its models, so presence here means "detected and auto-imported".
  const localProviders = useMemo(() => localProvidersOf(providers), [providers])
  const localModels = useMemo(
    () => localModelsOf(activeModels, providers),
    [activeModels, providers]
  )
  // Only the servers that contributed models: the Ollama row is seeded
  // even when Ollama is not running.
  const detectedLocalProviders = useMemo(
    () => localProviders.filter((p) => localModels.some((m) => m.provider_id === p.id)),
    [localProviders, localModels]
  )
  // "Ollama and LM Studio"; no-break spaces keep "LM Studio" on one line.
  const localProviderNames = useMemo(
    () =>
      new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(
        detectedLocalProviders.map((p) => p.name.replace(/ /g, '\u00a0'))
      ),
    [i18n.language, detectedLocalProviders]
  )

  // Initial check when dialog opens
  useEffect(() => {
    if (isDialogOpen && step === 'checking') {
      performInitialCheck()
    }
  }, [isDialogOpen, step])

  async function performInitialCheck() {
    // First, check if onboarding was already completed
    const onboardingComplete = await getSetting('onboarding_complete')
    if (onboardingComplete === 'true') {
      setDialogOpen(false)
      return
    }

    // A running local server was detected and its models auto-imported by the
    // seed: acknowledge the import but keep the provider stage visible —
    // the user may still want other providers and models.
    if (localModels.length > 0) {
      setStep('local-ready')
      return
    }

    // Models from explicitly configured providers: the provider choice was
    // already made, so the provider stage is satisfied.
    if (activeModels.length > 0) {
      await proceedToSyncOrFinish()
      return
    }

    setStep('no-provider')
  }

  // "Check again": the user may have started a local server after launch.
  async function handleCheckAgain() {
    setRechecking(true)
    setNothingFound(false)
    try {
      await detectLocalModelServers()
    } finally {
      setRechecking(false)
    }
    const state = useModelStore.getState()
    const active = state.models.filter((m) => !m.is_deleted)
    if (localModelsOf(active, state.providers).length > 0) {
      setStep('local-ready')
      return
    }
    if (active.length > 0) {
      await proceedToSyncOrFinish()
      return
    }
    setNothingFound(true)
  }

  // When provider dialog closes, refresh data
  async function handleProviderDialogClose(open: boolean) {
    setProviderDialogOpen(open)
    if (!open) {
      // Refresh models after provider configuration
      await loadModelsAndProviders()
      const updatedModels = useModelStore.getState().models.filter((m) => !m.is_deleted)
      if (updatedModels.length > 0) {
        await proceedToSyncOrFinish()
      }
    }
  }

  // Provider stage satisfied (at least one usable model): persist
  // completion, then offer sync as the flow's final step (ADR 04 §7) when
  // the backend still wants the card.
  async function proceedToSyncOrFinish() {
    await saveSetting('onboarding_complete', 'true')

    const syncSetup = useSyncSetupStore.getState()
    if (!syncSetup.info) {
      await syncSetup.load()
    }
    if (useSyncSetupStore.getState().info?.needs_onboarding) {
      setStep('sync')
      return
    }
    setStep('complete')
    setDialogOpen(false)
  }

  // The sync card is the onboarding flow's final step: whatever the user
  // chose there (enable, join, or decline), the flow is done.
  function finishSyncStep() {
    setStep('complete')
    setDialogOpen(false)
  }

  function renderContent() {
    switch (step) {
      case 'checking':
        return (
          <div className="flex flex-col items-center justify-center py-12 space-y-4">
            <Loader2 className="size-12 animate-spin text-primary" />
            <p className="text-lg font-medium">{t('settingUp')}</p>
            <p className="text-sm text-muted-foreground">{t('checkingForModels')}</p>
          </div>
        )

      case 'no-provider':
        return (
          <div className="flex flex-col items-center justify-center py-8 space-y-6">
            <div className="rounded-2xl bg-muted p-4">
              <BotIcon className="size-10 text-foreground" />
            </div>
            <div className="text-center space-y-2">
              <h3 className="text-xl font-semibold">{t('configureProvider')}</h3>
              <p className="text-muted-foreground max-w-md">{t('configureProviderDesc')}</p>
            </div>
            <div className="flex flex-col gap-3 w-full max-w-xs">
              <Button onClick={() => setProviderDialogOpen(true)} size="lg">
                <Bot className="size-4 mr-2" />
                {t('setupProvider')}
                <ArrowRight className="size-4 ml-2" />
              </Button>
              <Button variant="outline" onClick={handleCheckAgain} disabled={rechecking}>
                <RefreshCw className={`size-4 mr-2 ${rechecking ? 'animate-spin' : ''}`} />
                {rechecking ? t('checkingAgain') : t('checkAgain')}
              </Button>
            </div>
            {nothingFound && (
              <p role="status" className="text-sm text-muted-foreground text-center max-w-sm">
                {t('nothingFound')}
              </p>
            )}
          </div>
        )

      case 'local-ready':
        return (
          <div className="flex flex-col items-center justify-center py-8 space-y-6">
            <div className="flex items-center gap-3" data-testid="local-provider-logos">
              {detectedLocalProviders.map((p) => (
                // The icons are full-bleed squares (Ollama's is white), so
                // the ring keeps each tile visible on the dialog surface.
                <div
                  key={p.id}
                  className="size-14 overflow-hidden rounded-2xl shadow-sm ring-1 ring-border"
                >
                  <ProviderLogo
                    providerType={p.provider_type}
                    name={p.name}
                    className="size-full"
                  />
                </div>
              ))}
            </div>
            <div className="text-center space-y-2">
              <h3 className="text-xl font-semibold">{t('localReady')}</h3>
              <p className="text-muted-foreground max-w-md">
                {t('localFoundModels', {
                  count: localModels.length,
                  providers: localProviderNames,
                })}
              </p>
            </div>
            <div className="flex flex-col gap-3 w-full max-w-xs">
              <Button onClick={proceedToSyncOrFinish} size="lg">
                {t('continue')}
                <ArrowRight className="size-4 ml-2" />
              </Button>
              <Button variant="outline" onClick={() => setProviderDialogOpen(true)}>
                <Bot className="size-4 mr-2" />
                {t('addMoreProviders')}
              </Button>
            </div>
          </div>
        )

      case 'sync':
        return <SyncOnboardingCard onDone={finishSyncStep} />

      default:
        return null
    }
  }

  return (
    <>
      <Dialog open={isDialogOpen && step !== 'complete'} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg" showCloseButton={step !== 'sync'}>
          {step !== 'sync' && (
            <>
              <DialogTitle className="sr-only">{t('welcome')}</DialogTitle>
              <DialogDescription className="sr-only">
                Set up an AI provider to get started
              </DialogDescription>
            </>
          )}
          {renderContent()}
        </DialogContent>
      </Dialog>

      <ProviderSettingsDialog open={providerDialogOpen} onOpenChange={handleProviderDialogClose} />
    </>
  )
}
