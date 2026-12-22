// Settings > Auxiliary Models: models for background work (titles and
// summaries, image questions, Auto-mode review). Each falls back to the
// current conversation model when unset.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { fetchModelCapabilities } from '@/hooks/useModelCapabilities'
import { invalidateVisionFallbackStatus } from '@/hooks/useVisionFallbackStatus'
import { logger } from '@/lib/logger'
import { AUTO_REVIEW_MODEL_KEY, invalidateAutoReviewStatus } from '@/lib/permission-mode'
import { useModelStore } from '@/stores/modelStore'
import { useSettingsStore } from '@/stores/settingsStore'
import type { Model, Provider } from '@/types'
import { SETTINGS_CONTROL_WIDTH, SettingsGroup, SettingsPage, SettingsRow } from './settings-layout'

// Radix Select reserves the empty string, so "use the conversation model"
// (stored as '') gets its own sentinel value in the picker.
const DEFAULT_VALUE = '__conversation_model__'

const AUX_TINY_MODEL_KEY = 'aux_tiny_model_id'
const AUX_VISION_MODEL_KEY = 'aux_vision_model_id'

interface ModelPickerProps {
  id: string
  value: string
  models: Model[] | null
  onChange: (modelId: string) => void
  /** Shown instead of the list when `models` is empty. */
  emptyText?: string
}

function ModelPicker({ id, value, models, onChange, emptyText }: ModelPickerProps) {
  const { t } = useTranslation('settings')
  const getModelById = useModelStore((state) => state.getModelById)
  const getProviderById = useModelStore((state) => state.getProviderById)
  const selected = value ? getModelById(value) : undefined

  // Group models under their provider, keeping the store's order.
  const groups = new Map<string, { provider: Provider | undefined; models: Model[] }>()
  for (const model of models ?? []) {
    const group = groups.get(model.provider_id) ?? {
      provider: getProviderById(model.provider_id),
      models: [],
    }
    group.models.push(model)
    groups.set(model.provider_id, group)
  }
  // Keep a selected model visible even when it is filtered out of the list
  // (e.g. its vision capability could not be confirmed).
  const selectedListed = (models ?? []).some((model) => model.id === selected?.id)

  return (
    <Select
      value={selected ? selected.id : DEFAULT_VALUE}
      onValueChange={(next) => onChange(next === DEFAULT_VALUE ? '' : next)}
    >
      <SelectTrigger id={id} className={SETTINGS_CONTROL_WIDTH}>
        <SelectValue>{selected ? selected.name : t('conversationModelShort')}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end" className="max-h-80 max-w-sm">
        <SelectItem value={DEFAULT_VALUE}>{t('useCurrentConversationModelDefault')}</SelectItem>
        {selected && !selectedListed && (
          <SelectItem value={selected.id}>{selected.name}</SelectItem>
        )}
        {models === null ? (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">
            {t('checkingVisionModels')}
          </div>
        ) : models.length === 0 && emptyText ? (
          <div className="max-w-xs px-2 py-1.5 text-xs text-muted-foreground">{emptyText}</div>
        ) : (
          [...groups.entries()].map(([providerId, group]) => (
            <SelectGroup key={providerId}>
              <SelectSeparator />
              <SelectLabel>{group.provider?.name ?? providerId}</SelectLabel>
              {group.models.map((model) => (
                <SelectItem key={model.id} value={model.id}>
                  {model.name}
                </SelectItem>
              ))}
            </SelectGroup>
          ))
        )}
      </SelectContent>
    </Select>
  )
}

// Models confirmed to accept image input; null while capabilities resolve.
function useVisionModels(models: Model[]): Model[] | null {
  const getProviderById = useModelStore((state) => state.getProviderById)
  const [visionModels, setVisionModels] = useState<Model[] | null>(null)

  useEffect(() => {
    let cancelled = false
    const resolve = async () => {
      const resolved = await Promise.all(
        models.map(async (model) => {
          const provider = getProviderById(model.provider_id)
          if (!provider) return null
          const capabilities = await fetchModelCapabilities(provider.provider_type, model.model_id)
          return capabilities.supports_vision === true ? model : null
        })
      )
      if (!cancelled) setVisionModels(resolved.filter((model): model is Model => model !== null))
    }
    void resolve()
    return () => {
      cancelled = true
    }
  }, [models, getProviderById])

  return visionModels
}

export function AuxModelsSettings() {
  const { t } = useTranslation('settings')
  const models = useModelStore((state) => state.models)
  const loadModels = useModelStore((state) => state.loadModels)
  const loadProviders = useModelStore((state) => state.loadProviders)
  const getSetting = useSettingsStore((state) => state.getSetting)
  const saveSetting = useSettingsStore((state) => state.saveSetting)

  const [tinyModelId, setTinyModelId] = useState('')
  const [visionModelId, setVisionModelId] = useState('')
  const [reviewModelId, setReviewModelId] = useState('')
  const visionModels = useVisionModels(models)

  useEffect(() => {
    void loadProviders()
    void loadModels()
    const load = async () => {
      setTinyModelId((await getSetting(AUX_TINY_MODEL_KEY)) ?? '')
      setVisionModelId((await getSetting(AUX_VISION_MODEL_KEY)) ?? '')
      setReviewModelId((await getSetting(AUTO_REVIEW_MODEL_KEY)) ?? '')
    }
    void load()
  }, [loadProviders, loadModels, getSetting])

  const save = async (
    key: string,
    modelId: string,
    setLocal: (id: string) => void,
    afterSave?: () => void
  ) => {
    setLocal(modelId)
    try {
      await saveSetting(key, modelId)
      afterSave?.()
    } catch (error) {
      logger.error(`Failed to save ${key}:`, error)
      toast.error(t('saveFailed'))
    }
  }

  return (
    <SettingsPage section="auxModels">
      <SettingsGroup>
        <SettingsRow
          label={t('auxTinyModel')}
          description={t('chooseModelForTiny')}
          htmlFor="aux-tiny-model"
          control={
            <ModelPicker
              id="aux-tiny-model"
              value={tinyModelId}
              models={models}
              onChange={(id) => void save(AUX_TINY_MODEL_KEY, id, setTinyModelId)}
            />
          }
        />
        <SettingsRow
          label={t('auxVisionModel')}
          description={t('chooseModelForVision')}
          htmlFor="aux-vision-model"
          control={
            <ModelPicker
              id="aux-vision-model"
              value={visionModelId}
              models={visionModels}
              emptyText={t('noVisionModels')}
              // The input-box image gate depends on the resolved fallback.
              onChange={(id) =>
                void save(
                  AUX_VISION_MODEL_KEY,
                  id,
                  setVisionModelId,
                  invalidateVisionFallbackStatus
                )
              }
            />
          }
        />
        <SettingsRow
          label={t('auxAutoReviewModel')}
          description={t('chooseModelForAutoReview')}
          htmlFor="aux-auto-review-model"
          control={
            <ModelPicker
              id="aux-auto-review-model"
              value={reviewModelId}
              models={models}
              // The input bar's Auto status depends on which model reviews.
              onChange={(id) =>
                void save(AUTO_REVIEW_MODEL_KEY, id, setReviewModelId, invalidateAutoReviewStatus)
              }
            />
          }
        />
      </SettingsGroup>
    </SettingsPage>
  )
}
