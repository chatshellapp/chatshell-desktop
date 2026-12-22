// Settings > MCP Servers: add, edit, connect, enable and delete MCP servers.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Ellipsis, Loader2, LogIn, Pencil, Plug, Plus, RefreshCw, Trash2 } from 'lucide-react'

import { McpServerConfigModal } from '@/components/mcp-server-config-modal'
import { McpServerAvatar } from '@/components/mcp-server-icon'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { logger } from '@/lib/logger'
import { useMcpStore, type McpConnectionStatus } from '@/stores/mcpStore'
import type { Tool } from '@/types'
import { getTransportType, isMcpTool, parseMcpConfig } from '@/types'
import { McpServerCapabilities } from './mcp-server-capabilities'
import {
  BulkToggleMenu,
  SettingsEmpty,
  SettingsGroup,
  SettingsIconButton,
  SettingsPage,
  SettingsRow,
  SettingsRowsSkeleton,
} from './settings-layout'

// Status dot labels on the MCP server list.
const STATUS_LABEL_KEYS = {
  idle: 'notConnected',
  connecting: 'connecting',
  connected: 'connected',
  needs_auth: 'authorizationRequired',
  error: 'connectionFailed',
} as const satisfies Record<McpConnectionStatus, string>

export function McpServersSettings() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')

  const servers = useMcpStore((state) => state.servers)
  const isLoading = useMcpStore((state) => state.isLoading)
  const ensureLoaded = useMcpStore((state) => state.ensureLoaded)
  const deleteServer = useMcpStore((state) => state.deleteServer)
  const toggleServer = useMcpStore((state) => state.toggleServer)
  const setAllEnabled = useMcpStore((state) => state.setAllEnabled)
  const startOAuth = useMcpStore((state) => state.startOAuth)
  const loadServers = useMcpStore((state) => state.loadServers)
  const connectServer = useMcpStore((state) => state.connectServer)
  const connectionStatus = useMcpStore((state) => state.connectionStatus)
  const needsAuth = useMcpStore((state) => state.needsAuth)
  const serverTools = useMcpStore((state) => state.serverTools)
  const serverFeatures = useMcpStore((state) => state.serverFeatures)
  const connectionErrors = useMcpStore((state) => state.connectionErrors)
  const probeResults = useMcpStore((state) => state.probeResults)

  const [configOpen, setConfigOpen] = useState(false)
  const [editingServer, setEditingServer] = useState<Tool | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Tool | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [authorizingId, setAuthorizingId] = useState<string | null>(null)

  useEffect(() => {
    void ensureLoaded()
  }, [ensureLoaded])

  const mcpServers = servers.filter((server) => isMcpTool(server))
  const hasServers = mcpServers.length > 0

  const openEditor = (server: Tool | null) => {
    setEditingServer(server)
    setConfigOpen(true)
  }

  const handleToggle = async (id: string) => {
    try {
      await toggleServer(id)
    } catch (error) {
      logger.error('Failed to toggle MCP server:', error)
      toast.error(t('saveFailed'))
    }
  }

  const handleDelete = async (server: Tool) => {
    try {
      await deleteServer(server.id)
    } catch (error) {
      logger.error('Failed to delete MCP server:', error)
      toast.error(t('deleteServerFailed'))
    }
  }

  const handleOAuthConnect = async (serverId: string) => {
    setAuthorizingId(serverId)
    try {
      await startOAuth(serverId)
      await loadServers()
      // Explicitly reconnect after OAuth to clear needs_auth status
      void connectServer(serverId)
    } catch (error) {
      logger.error('OAuth connect failed', error)
    } finally {
      setAuthorizingId(null)
    }
  }

  const addButton = (
    <Button size="sm" onClick={() => openEditor(null)}>
      <Plus className="size-4" />
      {t('addServer')}
    </Button>
  )

  return (
    <SettingsPage
      section="mcpServers"
      actions={
        hasServers && (
          <>
            {addButton}
            <BulkToggleMenu
              allEnabled={mcpServers.every((server) => server.is_enabled)}
              allDisabled={mcpServers.every((server) => !server.is_enabled)}
              onSetAll={(enabled) => void setAllEnabled('mcp', enabled)}
            />
          </>
        )
      }
    >
      {hasServers ? (
        <SettingsGroup>
          {mcpServers.map((server) => {
            const transport = getTransportType(server)
            const config = parseMcpConfig(server.config)
            const status = connectionStatus[server.id] || 'idle'
            const probe = probeResults[server.id]
            const isNeedsAuth = status === 'needs_auth'
            const target =
              transport === 'http'
                ? server.endpoint
                : [config?.command, ...(config?.args ?? [])].filter(Boolean).join(' ')

            return (
              <SettingsRow
                key={server.id}
                data-testid={`mcp-server-${server.id}`}
                media={
                  <McpServerAvatar
                    serverId={server.id}
                    status={status}
                    statusLabel={t(STATUS_LABEL_KEYS[status])}
                  />
                }
                label={
                  <>
                    <span className="truncate">{server.name}</span>
                    <Badge variant="outline" className="font-mono text-2xs">
                      {transport === 'http' ? 'HTTP' : 'STDIO'}
                    </Badge>
                    {needsAuth[server.id] && (
                      <Badge variant="outline" className="border-warning/40 text-warning">
                        {t('tools:signInExpired')}
                      </Badge>
                    )}
                  </>
                }
                description={
                  <div className="grid gap-0.5">
                    {target && <span className="truncate font-mono">{target}</span>}
                    {server.description && <span>{server.description}</span>}
                  </div>
                }
                control={
                  <>
                    {isNeedsAuth ? (
                      <Button
                        size="sm"
                        disabled={authorizingId === server.id}
                        onClick={() => void handleOAuthConnect(server.id)}
                      >
                        {authorizingId === server.id ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <LogIn className="size-4" />
                        )}
                        {t('connect')}
                      </Button>
                    ) : (
                      <Switch
                        aria-label={server.name}
                        checked={server.is_enabled}
                        onCheckedChange={() => void handleToggle(server.id)}
                      />
                    )}
                    <SettingsIconButton
                      label={t('refreshConnection')}
                      onClick={() => void connectServer(server.id)}
                      disabled={status === 'connecting'}
                    >
                      <RefreshCw
                        className={`size-4 ${status === 'connecting' ? 'animate-spin' : ''}`}
                      />
                    </SettingsIconButton>
                    <DropdownMenu>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8"
                              aria-label={t('moreActions')}
                            >
                              <Ellipsis className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                        </TooltipTrigger>
                        <TooltipContent>{t('moreActions')}</TooltipContent>
                      </Tooltip>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => openEditor(server)}>
                          <Pencil />
                          {tc('edit')}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => setPendingDelete(server)}
                        >
                          <Trash2 />
                          {tc('delete')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                }
              >
                {isNeedsAuth && probe?.status === 'needs_oauth' && (
                  <p className="rounded-md bg-warning/10 px-2.5 py-1.5 text-xs text-muted-foreground">
                    {t('serverRequiresOauth')}
                    {probe.scopes_supported?.length
                      ? t('scopes', { scopes: probe.scopes_supported.join(', ') })
                      : ''}
                  </p>
                )}

                {status === 'error' && connectionErrors[server.id] && (
                  <p className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs break-all text-destructive">
                    {connectionErrors[server.id]}
                    {probe?.status === 'error' && probe.error && (
                      <span className="mt-1 block">{probe.error}</span>
                    )}
                  </p>
                )}

                {status === 'connected' && serverTools[server.id] && (
                  <McpServerCapabilities
                    tools={serverTools[server.id]}
                    features={serverFeatures[server.id]}
                    expanded={expandedId === server.id}
                    onToggle={() => setExpandedId(expandedId === server.id ? null : server.id)}
                  />
                )}
              </SettingsRow>
            )
          })}
        </SettingsGroup>
      ) : isLoading ? (
        <SettingsRowsSkeleton rows={2} />
      ) : (
        <SettingsEmpty
          icon={Plug}
          title={t('mcpEmptyTitle')}
          description={t('mcpEmptyDescription')}
          action={addButton}
        />
      )}

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('deleteServerTitle', { name: pendingDelete?.name ?? '' })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t('deleteServerDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tc('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => pendingDelete && void handleDelete(pendingDelete)}
            >
              {tc('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <McpServerConfigModal
        open={configOpen}
        onOpenChange={setConfigOpen}
        editingServer={editingServer}
      />
    </SettingsPage>
  )
}
