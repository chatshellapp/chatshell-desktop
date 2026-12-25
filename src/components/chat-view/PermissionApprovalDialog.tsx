// Approval dialog for the tool permission gate (ask mode). Fed by the
// permission store (a FIFO queue: each stream has at most one pending
// approval, but several conversations can stream at once — the dialog
// shows the oldest and counts the rest); answers go back through the
// `resolve_permission` command. Buttons arm after a short delay so a
// composer keystroke cannot answer the prompt reflexively (omp's
// anti-reflex measure).

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { invoke } from '@tauri-apps/api/core'
import { ShieldAlert, ShieldQuestion, TriangleAlert } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  usePermissionStore,
  type PermissionDeclared,
  type PermissionEscape,
  type PermissionGrant,
  type PermissionWarningKind,
  type SavedRule,
} from '@/stores/permissionStore'
import { describeRule } from '@/lib/cli-rules'
import { logger } from '@/lib/logger'

/// Buttons stay disabled for this long after the dialog opens.
const ARM_DELAY_MS = 500

/** Exactly what an approval covers: bash keys as chips (every segment of
 * a compound is listed), other scopes as one line. */
function GrantScopeView({
  t,
  grant,
  label,
}: {
  t: TFunction
  grant: PermissionGrant
  label: 'scope' | 'rememberScope'
}) {
  if (grant.kind === 'bash') {
    return (
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">{t(`permission.${label}.bash`)}</p>
        <div className="flex flex-wrap gap-1.5" data-testid={`${label}-chips`}>
          {grant.bases.map((base) => (
            <Badge key={base} variant="secondary" className="font-mono text-xs">
              {base}
            </Badge>
          ))}
        </div>
      </div>
    )
  }
  let text: string
  switch (grant.kind) {
    case 'tool':
      text = t(`permission.${label}.tool`, { tool: grant.tool })
      break
    case 'server_tool':
      text = t(`permission.${label}.serverTool`, { subject: `${grant.server}/${grant.tool}` })
      break
    case 'directory':
      text = t(`permission.${label}.directory`, { tool: grant.tool, dir: grant.dir })
      break
  }
  return <p className="text-xs text-muted-foreground break-all">{text}</p>
}

/** The agent's own reason for a shell command and the rule it suggests.
 * Shown as the agent's claim, never as an authorization. */
function DeclaredView({ t, declared }: { t: TFunction; declared: PermissionDeclared }) {
  return (
    <div className="grid gap-1.5 rounded-md border px-3 py-2 text-xs">
      {declared.justification && (
        <div className="space-y-0.5">
          <p>{t('permission.declared.justification')}</p>
          <p className="break-words text-muted-foreground">{declared.justification}</p>
        </div>
      )}
      {declared.suggested_rule.length > 0 && (
        <div className="space-y-0.5">
          <p>{t('permission.declared.suggestedRule')}</p>
          <p className="font-mono break-all text-muted-foreground">
            {declared.suggested_rule.join(' ')}
          </p>
        </div>
      )}
    </div>
  )
}

/** What approving also widens for this one run, and what the sandbox will
 * still block (disclosed up front: a second card follows if it does). */
function EscapeView({ t, escape }: { t: TFunction; escape: PermissionEscape }) {
  return (
    <div className="grid gap-1.5 rounded-md border px-3 py-2 text-xs">
      {escape.outside && <p>{t('permission.escape.outside')}</p>}
      {escape.writable_roots.length > 0 && (
        <div className="space-y-0.5">
          <p>{t('permission.escape.widens')}</p>
          {escape.writable_roots.map((dir) => (
            <p key={dir} className="font-mono break-all text-muted-foreground">
              {dir}
            </p>
          ))}
        </div>
      )}
      {escape.network && (
        <div className="space-y-0.5">
          <p>{t('permission.escape.network')}</p>
          <p className="font-mono break-all text-muted-foreground">{escape.network}</p>
        </div>
      )}
      {escape.unbounded.length > 0 && (
        <div className="space-y-0.5">
          <p>{t('permission.escape.unbounded')}</p>
          {escape.unbounded.map((path) => (
            <p key={path} className="font-mono break-all text-muted-foreground">
              {path}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}

/** The rules "Always allow" or "Never" would save, one line each. */
function RuleProposalView({
  t,
  rules,
  label,
}: {
  t: TFunction
  rules: SavedRule[]
  label: 'allow' | 'deny'
}) {
  return (
    <div className="space-y-0.5" data-testid={`rules-${label}`}>
      <p>{t(`permission.rules.${label}`, { count: rules.length })}</p>
      {rules.map((rule) => (
        <p key={describeRule(t, rule)} className="font-mono break-all text-muted-foreground">
          {describeRule(t, rule)}
        </p>
      ))}
    </div>
  )
}

function warningText(t: TFunction, kind: PermissionWarningKind): string {
  switch (kind) {
    case 'security':
      return t('permission.warning.security')
    case 'unparsed':
      return t('permission.warning.unparsed')
    case 'network':
      return t('permission.warning.network')
    case 'private_network':
      return t('permission.warning.privateNetwork')
    case 'sensitive_read':
      return t('permission.warning.sensitiveRead')
    case 'sensitive_write':
      return t('permission.warning.sensitiveWrite')
    case 'outside_deletion':
      return t('permission.warning.outsideDeletion')
    case 'mcp_destructive':
      return t('permission.warning.mcpDestructive')
    case 'outside_sandbox':
      return t('permission.warning.outsideSandbox')
    case 'sandbox':
      return t('permission.warning.sandbox')
    case 'sandbox_network':
      return t('permission.warning.sandboxNetwork')
    case 'sandbox_credentials':
      return t('permission.warning.sandboxCredentials')
    case 'sandbox_startup':
      return t('permission.warning.sandboxStartup')
  }
}

type Decision =
  | 'allow-once'
  | 'allow-session'
  | 'deny'
  | 'retry-unsandboxed'
  | 'allow-network-session'
  | 'allow-always'
  | 'deny-always'

export function PermissionApprovalDialog() {
  const { t } = useTranslation('chat')
  const queue = usePermissionStore((state) => state.pending)
  const remove = usePermissionStore((state) => state.remove)
  const pending = queue[0]
  const [armed, setArmed] = useState(false)
  const [remember, setRemember] = useState(false)

  useEffect(() => {
    if (!pending) return
    setArmed(false)
    setRemember(false)
    const timer = setTimeout(() => setArmed(true), ARM_DELAY_MS)
    return () => clearTimeout(timer)
  }, [pending])

  if (!pending) return null

  const escalation = pending.escalation ?? null
  // The network card shown before a jailed command runs (nothing was
  // blocked yet), as opposed to a denial card after a sandboxed run.
  const beforeRun = escalation?.retry_option === false
  const escape = pending.escape ?? null
  const allowRules = pending.rules?.allow?.length ? pending.rules.allow : null
  const denyRules = pending.rules?.deny?.length ? pending.rules.deny : null
  // On an escalation card "Always allow" saves a network rule, so it only
  // stands next to the network option.
  const offerAllowAlways = Boolean(allowRules) && (!escalation || escalation.network_option)

  const answer = async (decision: Decision) => {
    const requestId = pending.requestId
    remove(requestId)
    try {
      await invoke('resolve_permission', {
        request: {
          requestId,
          decision,
          remember:
            remember &&
            (decision === 'allow-once' || decision === 'allow-session') &&
            Boolean(pending.remember),
        },
      })
    } catch (error) {
      logger.error('[PermissionApprovalDialog] resolve_permission failed:', error)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && answer('deny')}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {escalation ? (
              <ShieldAlert className="size-5 shrink-0 text-destructive" />
            ) : (
              <ShieldQuestion className="size-5 shrink-0 text-destructive" />
            )}
            {escalation
              ? t(
                  beforeRun ? 'permission.escalation.beforeRunTitle' : 'permission.escalation.title'
                )
              : t('permission.title')}
          </DialogTitle>
          <DialogDescription className="text-left">
            {escalation
              ? t(beforeRun ? 'permission.escalation.beforeRunBody' : 'permission.escalation.body')
              : t('permission.body', {
                  tool: pending.toolName,
                  subject: pending.subject,
                })}
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-md bg-muted px-3 py-2 font-mono text-xs break-all">
          {pending.subject}
        </div>
        {pending.warning && (
          <div
            role="alert"
            className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs"
          >
            <TriangleAlert className="size-4 shrink-0 text-destructive" />
            <div className="space-y-1">
              <p className="font-medium">{warningText(t, pending.warning.kind)}</p>
              <p className="break-all text-muted-foreground">{pending.warning.detail}</p>
            </div>
          </div>
        )}
        {pending.declared && <DeclaredView t={t} declared={pending.declared} />}
        {escape && <EscapeView t={t} escape={escape} />}
        {pending.grant && <GrantScopeView t={t} grant={pending.grant} label="scope" />}
        {((offerAllowAlways && allowRules) || denyRules) && (
          <div className="grid gap-1.5 rounded-md border px-3 py-2 text-xs">
            {offerAllowAlways && allowRules && (
              <RuleProposalView t={t} rules={allowRules} label="allow" />
            )}
            {denyRules && <RuleProposalView t={t} rules={denyRules} label="deny" />}
            <p className="text-muted-foreground">{t('permission.rules.manage')}</p>
          </div>
        )}
        {pending.remember && (
          <div className="grid gap-1.5 rounded-md border px-3 py-2.5">
            {/* Checkbox and label share one centered row; the scope text
                below is indented to the label (size-4 box + gap-2). */}
            <div className="flex items-center gap-2">
              <Checkbox
                id="permission-remember"
                checked={remember}
                disabled={!armed}
                onCheckedChange={(checked) => setRemember(checked === true)}
              />
              <Label htmlFor="permission-remember" className="cursor-pointer">
                {t('permission.remember')}
              </Label>
            </div>
            <div className="pl-6">
              <GrantScopeView t={t} grant={pending.remember} label="rememberScope" />
            </div>
          </div>
        )}
        {queue.length > 1 && (
          <p className="text-xs text-muted-foreground">
            {t('permission.queueCount', { count: queue.length - 1 })}
          </p>
        )}
        {escalation ? (
          // Escalation labels are long: stack full-width actions, most
          // likely escape first, denial last.
          <DialogFooter className="flex-col gap-2 sm:flex-col">
            {escalation.network_option && (
              <Button
                className="w-full"
                disabled={!armed}
                onClick={() => answer('allow-network-session')}
              >
                {t('permission.escalation.allowNetwork')}
              </Button>
            )}
            {offerAllowAlways && (
              <Button
                className="w-full"
                variant="secondary"
                disabled={!armed}
                onClick={() => answer('allow-always')}
              >
                {t('permission.alwaysAllowNetwork')}
              </Button>
            )}
            {escalation.retry_option !== false && (
              <Button
                className="w-full"
                variant={escalation.network_option ? 'secondary' : 'default'}
                disabled={!armed}
                onClick={() => answer('retry-unsandboxed')}
              >
                {t('permission.escalation.retryOutside')}
              </Button>
            )}
            <Button
              className="w-full"
              variant="outline"
              disabled={!armed}
              onClick={() => answer('deny')}
            >
              {t('permission.deny')}
            </Button>
            {denyRules && (
              <Button
                className="w-full"
                variant="outline"
                disabled={!armed}
                onClick={() => answer('deny-always')}
              >
                {t('permission.never')}
              </Button>
            )}
          </DialogFooter>
        ) : (
          <DialogFooter className="gap-2 sm:justify-between">
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button variant="outline" disabled={!armed} onClick={() => answer('deny')}>
                {t('permission.deny')}
              </Button>
              {denyRules && (
                <Button variant="outline" disabled={!armed} onClick={() => answer('deny-always')}>
                  {t('permission.never')}
                </Button>
              )}
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              {offerAllowAlways && (
                <Button
                  variant="secondary"
                  disabled={!armed}
                  onClick={() => answer('allow-always')}
                >
                  {t('permission.alwaysAllow')}
                </Button>
              )}
              {pending.grant && (
                <Button
                  variant="secondary"
                  disabled={!armed}
                  onClick={() => answer('allow-session')}
                >
                  {t('permission.allowSession')}
                </Button>
              )}
              <Button disabled={!armed} onClick={() => answer('allow-once')}>
                {t('permission.allowOnce')}
              </Button>
            </div>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
