// Saved command rules: network, write and deny rules the user created from
// an approval card ("Always allow" / "Never"), an auto-mode marker, or
// here. They live in a per-device file and never sync. Rules are only ever
// created by the user; the agent can suggest one but never save it.

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ListChecks, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  addCliRules,
  describeRule,
  listCliRules,
  removeCliRule,
  updateCliRule,
} from '@/lib/cli-rules'
import { logger } from '@/lib/logger'
import type { SavedRule, SavedRuleKind } from '@/stores/permissionStore'
import { SettingsCard } from './settings-card'

const KINDS: SavedRuleKind[] = ['network', 'write', 'deny']

interface Draft {
  id: string
  kind: SavedRuleKind
  command: string
  host: string
  path: string
}

const EMPTY_DRAFT: Draft = { id: '', kind: 'network', command: '', host: '', path: '' }

function toDraft(rule: SavedRule): Draft {
  return {
    id: rule.id,
    kind: rule.kind,
    command: rule.prefix.join(' '),
    host: rule.host ?? '',
    path: rule.path ?? '',
  }
}

/** The rule a draft describes; the backend validates it. */
function fromDraft(draft: Draft): SavedRule {
  const prefix = draft.command.trim().split(/\s+/).filter(Boolean)
  const host = draft.kind === 'network' ? draft.host.trim() : ''
  const path = draft.kind === 'network' ? '' : draft.path.trim()
  return {
    id: draft.id,
    kind: draft.kind,
    prefix,
    host: host || null,
    path: path || null,
    createdAt: 0,
  }
}

function RuleForm({
  initial,
  onSubmit,
  onCancel,
}: {
  initial: Draft
  onSubmit: (rule: SavedRule) => Promise<boolean>
  onCancel?: () => void
}) {
  const { t } = useTranslation('settings')
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }))
  const complete =
    draft.kind === 'network'
      ? Boolean(draft.command.trim())
      : draft.kind === 'write'
        ? Boolean(draft.path.trim())
        : Boolean(draft.command.trim() || draft.path.trim())

  return (
    <form
      className="grid gap-2 rounded-md border p-3"
      data-testid="saved-rule-form"
      onSubmit={async (event) => {
        event.preventDefault()
        setBusy(true)
        const saved = await onSubmit(fromDraft(draft))
        setBusy(false)
        if (saved && !initial.id) setDraft({ ...EMPTY_DRAFT, kind: draft.kind })
      }}
    >
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('savedRulesKind')}>
        {KINDS.map((kind) => (
          <Button
            key={kind}
            type="button"
            size="sm"
            role="radio"
            aria-checked={draft.kind === kind}
            variant={draft.kind === kind ? 'secondary' : 'ghost'}
            className="h-7 text-xs"
            disabled={Boolean(initial.id) && initial.kind !== kind}
            onClick={() => set({ kind })}
          >
            {t(`savedRulesKinds.${kind}`)}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t(`savedRulesKindHints.${draft.kind}`)}</p>
      <Input
        value={draft.command}
        onChange={(event) => set({ command: event.target.value })}
        placeholder={draft.kind === 'deny' ? 'git push --force' : 'gh'}
        aria-label={t('savedRulesCommand')}
        className="h-8 font-mono text-xs"
      />
      {draft.kind === 'network' ? (
        <Input
          value={draft.host}
          onChange={(event) => set({ host: event.target.value })}
          placeholder={t('savedRulesHostPlaceholder')}
          aria-label={t('savedRulesHost')}
          className="h-8 font-mono text-xs"
        />
      ) : (
        <Input
          value={draft.path}
          onChange={(event) => set({ path: event.target.value })}
          placeholder={draft.kind === 'write' ? '~/.cache/my-tool' : '~/Documents/private'}
          aria-label={t('savedRulesPath')}
          className="h-8 font-mono text-xs"
        />
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            {t('savedRulesCancel')}
          </Button>
        )}
        <Button type="submit" variant="outline" size="sm" disabled={!complete || busy}>
          {initial.id ? t('savedRulesSave') : t('savedRulesAdd')}
        </Button>
      </div>
    </form>
  )
}

export function SavedRules() {
  const { t } = useTranslation('settings')
  const [rules, setRules] = useState<SavedRule[] | null>(null)
  const [editing, setEditing] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setRules(await listCliRules())
    } catch (error) {
      logger.error('[SavedRules] list_cli_rules failed:', error)
      setRules([])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const add = async (rule: SavedRule) => {
    try {
      await addCliRules([rule])
      await load()
      return true
    } catch (error) {
      logger.error('[SavedRules] add_cli_rules failed:', error)
      toast.error(t('savedRulesInvalid', { error: String(error) }))
      return false
    }
  }

  const update = async (rule: SavedRule) => {
    try {
      await updateCliRule(rule)
      setEditing(null)
      await load()
      return true
    } catch (error) {
      logger.error('[SavedRules] update_cli_rule failed:', error)
      toast.error(t('savedRulesInvalid', { error: String(error) }))
      return false
    }
  }

  const remove = async (id: string) => {
    try {
      await removeCliRule(id)
    } catch (error) {
      logger.error('[SavedRules] remove_cli_rule failed:', error)
      toast.error(t('savedRulesRemoveFailed'))
    }
    await load()
  }

  if (!rules) return null

  return (
    <SettingsCard
      icon={ListChecks}
      title={t('savedRules')}
      description={t('savedRulesDescription')}
    >
      <div className="grid gap-1.5" data-testid="saved-rules-list">
        <p className="text-xs text-muted-foreground" data-testid="saved-rules-count">
          {t('savedRulesCount', { count: rules.length })}
        </p>
        {rules.map((rule) =>
          editing === rule.id ? (
            <RuleForm
              key={rule.id}
              initial={toDraft(rule)}
              onSubmit={update}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <div
              key={rule.id}
              className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5"
              data-testid="saved-rule"
            >
              <span className="min-w-0 break-all font-mono text-xs">{describeRule(t, rule)}</span>
              <div className="flex shrink-0 gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={t('savedRulesEdit', { rule: describeRule(t, rule) })}
                  onClick={() => setEditing(rule.id)}
                >
                  <Pencil className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={t('savedRulesRemove', { rule: describeRule(t, rule) })}
                  onClick={() => void remove(rule.id)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          )
        )}
      </div>
      <RuleForm initial={EMPTY_DRAFT} onSubmit={add} />
    </SettingsCard>
  )
}
