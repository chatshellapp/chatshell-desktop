// The provider editor: provider list on the left, the selected provider's
// form, models and save footer on the right. The one implementation behind
// both the Settings "LLM Provider" page and the standalone provider dialog
// (onboarding, composer setup CTA), so the two never drift apart.

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { useModelStore } from '@/stores/modelStore'
import { ProviderForm } from './provider-form'
import { ModelsTable } from './models-table'
import { FetchModelsDialog } from './fetch-models-dialog'
import { AddModelDialog } from './add-model-dialog'
import { EditModelDialog } from './edit-model-dialog'
import { useProviderSettings } from './useProviderSettings'
import { ProviderSidebar } from './provider-sidebar'
import { ProviderLogo } from './provider-logo'
import { isCustomProvider, isCustomProviderType, type LLMProvider } from './types'
import {
  BUILTIN_PROVIDERS,
  hasCredential,
  isSupportedFetchProvider,
  requiresApiKey,
} from './constants'

const noop = () => {}

interface ProviderSettingsPanelProps {
  open: boolean
  /** Called with `false` after a save that leaves the provider usable, so a
   * hosting dialog can close. */
  onOpenChange?: (open: boolean) => void
  /** Provider row to focus on open (composer's setup CTA). */
  initialProviderId?: string | null
  /** Shows a Cancel button in the footer (dialog hosts). */
  onCancel?: () => void
}

export function ProviderSettingsPanel({
  open,
  onOpenChange = noop,
  initialProviderId,
  onCancel,
}: ProviderSettingsPanelProps) {
  const { t } = useTranslation('providers')
  const {
    selectedProvider,
    setSelectedProvider,
    apiKey,
    setApiKey,
    showApiKey,
    setShowApiKey,
    apiBaseUrl,
    setApiBaseUrl,
    providerName,
    setProviderName,
    apiStyle,
    setApiStyle,
    compatibilityType,
    setCompatibilityType,
    editingCustomProviderId,
    setEditingCustomProviderId,
    models,
    fetchModalOpen,
    setFetchModalOpen,
    availableModels,
    isLoading,
    fetchError,
    modelSearchQuery,
    setModelSearchQuery,
    isSaving,
    existingProvider,
    modelsToDelete,
    originalModelNames,
    originalModelIds,
    storeProviders,
    addModelDialogOpen,
    setAddModelDialogOpen,
    editModelDialogOpen,
    setEditModelDialogOpen,
    editingModel,
    handleEditModelSave,
    handleUpdateModelName,
    handleDeleteModel,
    handleModelSettings,
    handleFetchModels,
    handleOpenFetchModal,
    handleToggleImportModel,
    handleAddManualModel,
    isModelImported,
    handleSave,
    groupedModels,
    savedWithoutModels,
    isDataLoaded,
  } = useProviderSettings(open, onOpenChange)

  const isCustom = isCustomProvider(selectedProvider)
  const displayName = existingProvider ? existingProvider.name : selectedProvider.name

  const effectiveProviderType = isCustom
    ? compatibilityType === 'anthropic'
      ? 'custom_anthropic'
      : 'custom_openai'
    : selectedProvider.id
  const effectiveApiStyle = isCustom && compatibilityType === 'openai' ? apiStyle : undefined
  const [signedIn, setSignedIn] = React.useState(false)

  const hasChanges =
    models.filter((m) => !m.isExisting).length > 0 ||
    modelsToDelete.length > 0 ||
    models.filter(
      (m) =>
        m.isExisting &&
        (originalModelNames[m.id] !== m.displayName || originalModelIds[m.id] !== m.modelId)
    ).length > 0 ||
    (existingProvider &&
      (existingProvider.api_key !== apiKey ||
        existingProvider.base_url !== apiBaseUrl ||
        existingProvider.name !== (isCustom ? providerName : selectedProvider.name) ||
        existingProvider.provider_type !== effectiveProviderType ||
        existingProvider.api_style !== effectiveApiStyle)) ||
    (!existingProvider && (isCustom || hasCredential(effectiveProviderType, apiKey, signedIn)))

  const appliedFocusRef = React.useRef<string | null>(null)
  const autoOpenedModelsRef = React.useRef<string | null>(null)

  // Focus the provider the composer asked for (setup CTA). Runs after the
  // data load so storeProviders carries the synced row.
  React.useEffect(() => {
    if (!open) {
      appliedFocusRef.current = null
      autoOpenedModelsRef.current = null
      return
    }
    if (!initialProviderId || !isDataLoaded) return
    if (appliedFocusRef.current === initialProviderId) return
    const provider = storeProviders.find((p) => p.id === initialProviderId)
    if (!provider) return
    appliedFocusRef.current = initialProviderId
    if (isCustomProviderType(provider.provider_type)) {
      setEditingCustomProviderId(provider.id)
      setSelectedProvider({
        id: provider.provider_type,
        name: provider.name,
        baseUrl: provider.base_url || '',
        isCustom: true,
      })
    } else {
      setEditingCustomProviderId(null)
      const template = BUILTIN_PROVIDERS.find((p) => p.id === provider.provider_type)
      if (template) setSelectedProvider(template)
    }
  }, [
    open,
    initialProviderId,
    isDataLoaded,
    storeProviders,
    setEditingCustomProviderId,
    setSelectedProvider,
  ])

  // A focused provider with zero models opens model selection immediately,
  // mirroring the iOS setup CTA. Only for the deep-linked entry point.
  React.useEffect(() => {
    if (!open || !initialProviderId || !isDataLoaded) return
    if (autoOpenedModelsRef.current === initialProviderId) return
    const provider = storeProviders.find((p) => p.id === initialProviderId)
    if (!provider) return
    const focusApplied = isCustomProviderType(provider.provider_type)
      ? editingCustomProviderId === provider.id
      : selectedProvider.id === provider.provider_type
    if (!focusApplied) return
    // Wait until the form holds THIS provider's credentials; otherwise the
    // auto-open can fire with the previous provider's key during the reload.
    if (existingProvider?.id !== provider.id) return
    const count = useModelStore
      .getState()
      .models.filter((model) => !model.is_deleted && model.provider_id === provider.id).length
    if (count > 0) {
      autoOpenedModelsRef.current = initialProviderId
      return
    }
    if (!isSupportedFetchProvider(provider.provider_type)) return
    if (requiresApiKey(provider.provider_type) && !apiKey.trim()) return
    if (isCustomProviderType(provider.provider_type) && !apiBaseUrl.trim()) return
    autoOpenedModelsRef.current = initialProviderId
    handleOpenFetchModal()
  }, [
    open,
    initialProviderId,
    isDataLoaded,
    storeProviders,
    editingCustomProviderId,
    selectedProvider.id,
    existingProvider?.id,
    apiKey,
    apiBaseUrl,
    handleOpenFetchModal,
  ])

  const handleSelectProvider = (provider: LLMProvider) => {
    if (provider.isCustom) {
      const storeProvider = storeProviders.find(
        (p) => p.provider_type === provider.id && p.name === provider.name
      )
      if (storeProvider) setEditingCustomProviderId(storeProvider.id)
    } else {
      setEditingCustomProviderId(null)
    }
    setSelectedProvider(provider)
  }

  return (
    <div className="flex min-h-0 flex-1">
      <ProviderSidebar
        selectedProvider={selectedProvider}
        onSelectProvider={handleSelectProvider}
        storeProviders={storeProviders}
        editingCustomProviderId={editingCustomProviderId}
      />

      {/* Provider Content */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex-1 overflow-y-auto p-6">
          <div className="space-y-6">
            {/* Compact provider identity; the page header already names the section. */}
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-muted/60">
                <ProviderLogo
                  providerType={effectiveProviderType}
                  name={displayName}
                  className="size-5"
                />
              </div>
              <div className="grid min-w-0 flex-1 gap-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  <h3 className="truncate text-base font-semibold">{displayName}</h3>
                  <Badge
                    variant={existingProvider ? 'secondary' : 'outline'}
                    data-testid="provider-status-badge"
                  >
                    {existingProvider ? t('statusConfigured') : t('statusNotSetUp')}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {existingProvider
                    ? t('manageProviderDescription', { name: displayName })
                    : isCustom
                      ? t('configureCustomEndpoint')
                      : t('configureApiSettings', { name: displayName })}
                </p>
              </div>
            </div>

            <ProviderForm
              apiKey={apiKey}
              onApiKeyChange={setApiKey}
              showApiKey={showApiKey}
              onShowApiKeyChange={setShowApiKey}
              apiBaseUrl={apiBaseUrl}
              onApiBaseUrlChange={setApiBaseUrl}
              selectedProvider={selectedProvider}
              providerName={providerName}
              onProviderNameChange={setProviderName}
              apiStyle={apiStyle}
              onApiStyleChange={setApiStyle}
              compatibilityType={compatibilityType}
              onCompatibilityTypeChange={setCompatibilityType}
              models={models}
              onSignedInChange={setSignedIn}
              onAddModels={handleOpenFetchModal}
            />

            <ModelsTable
              models={models}
              selectedProvider={selectedProvider}
              apiKey={apiKey}
              onOpenFetchModal={handleOpenFetchModal}
              onOpenAddModelDialog={() => setAddModelDialogOpen(true)}
              onUpdateModelName={handleUpdateModelName}
              onDeleteModel={handleDeleteModel}
              onModelSettings={handleModelSettings}
            />
          </div>
        </div>

        {/* Footer with Save Button */}
        <div className="shrink-0 border-t p-4 flex items-center justify-end gap-2">
          {savedWithoutModels && (
            <p className="mr-auto text-sm text-warning">{t('addModelsBeforeChatting')}</p>
          )}
          {onCancel && (
            <Button variant="outline" onClick={onCancel} disabled={isSaving}>
              {t('common:cancel')}
            </Button>
          )}
          <Button
            onClick={handleSave}
            disabled={
              isSaving || !hasChanges || !hasCredential(effectiveProviderType, apiKey, signedIn)
            }
          >
            {isSaving ? (
              <>
                <Loader2 className="size-4 mr-2 animate-spin" />
                {t('common:saving')}
              </>
            ) : existingProvider ? (
              t('common:save')
            ) : (
              t('saveConfiguration')
            )}
          </Button>
        </div>
      </div>

      {/* Fetch Models Dialog */}
      <FetchModelsDialog
        open={fetchModalOpen}
        onOpenChange={setFetchModalOpen}
        selectedProvider={selectedProvider}
        isLoading={isLoading}
        fetchError={fetchError}
        availableModels={availableModels}
        modelSearchQuery={modelSearchQuery}
        onModelSearchQueryChange={setModelSearchQuery}
        groupedModels={groupedModels}
        onToggleImportModel={handleToggleImportModel}
        isModelImported={isModelImported}
        onRetry={handleFetchModels}
        onAddManually={() => {
          setFetchModalOpen(false)
          setAddModelDialogOpen(true)
        }}
      />

      {/* Manual Add Model Dialog */}
      <AddModelDialog
        open={addModelDialogOpen}
        onOpenChange={setAddModelDialogOpen}
        onAddModel={handleAddManualModel}
      />

      {/* Edit Model Dialog */}
      <EditModelDialog
        open={editModelDialogOpen}
        model={editingModel}
        onOpenChange={setEditModelDialogOpen}
        onSave={handleEditModelSave}
      />
    </div>
  )
}
