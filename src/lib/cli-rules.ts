// Saved command rules (network, write, deny): the Tauri commands that
// manage them and a shared one-line description for cards, markers and
// Settings.

import { invoke } from '@tauri-apps/api/core'
import type { TFunction } from 'i18next'
import type { SavedRule } from '@/stores/permissionStore'

/** One-line, human description of a rule, e.g. "gh may use the network". */
export function describeRule(t: TFunction, rule: SavedRule): string {
  const command = rule.prefix.join(' ')
  const path = rule.path ?? ''
  switch (rule.kind) {
    case 'network':
      return rule.host
        ? t('common:cliRule.networkHost', { command, host: rule.host })
        : t('common:cliRule.network', { command })
    case 'write':
      return command
        ? t('common:cliRule.write', { command, path })
        : t('common:cliRule.writeAny', { path })
    case 'deny':
      return command
        ? t('common:cliRule.denyCommand', { command })
        : t('common:cliRule.denyPath', { path })
  }
}

export function listCliRules(): Promise<SavedRule[]> {
  return invoke<SavedRule[]>('list_cli_rules')
}

/** Saves new rules (validated; the backend assigns ids and timestamps) and
 * returns them (an existing equal rule is returned instead of a duplicate). */
export function addCliRules(rules: SavedRule[]): Promise<SavedRule[]> {
  return invoke<SavedRule[]>('add_cli_rules', { rules })
}

/** Replaces a saved rule with the same id (validated). */
export function updateCliRule(rule: SavedRule): Promise<SavedRule> {
  return invoke<SavedRule>('update_cli_rule', { rule })
}

/** Removes a rule; false when it was already gone. */
export function removeCliRule(id: string): Promise<boolean> {
  return invoke<boolean>('remove_cli_rule', { id })
}
