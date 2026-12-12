import { invoke } from '@tauri-apps/api/core'
import { logger } from '@/lib/logger'

/** One pre-warm per conversation and assistant at most this often; the
 * backend skips servers it confirmed recently anyway. */
const MIN_INTERVAL_MS = 30_000

const lastPrewarm = new Map<string, number>()

/**
 * Have the backend check or open, in the background, the MCP connections
 * the next send will use, so the send does not wait for them. Called when
 * a conversation opens and when the composer gets focus. Fire and forget.
 */
export function prewarmMcpConnections(
  conversationId: string | null | undefined,
  assistantId: string | null | undefined
): void {
  if (!conversationId && !assistantId) return
  const key = `${conversationId ?? ''}|${assistantId ?? ''}`
  const now = Date.now()
  if (now - (lastPrewarm.get(key) ?? -Infinity) < MIN_INTERVAL_MS) return
  lastPrewarm.set(key, now)
  invoke('prewarm_mcp_connections', {
    conversationId: conversationId ?? null,
    assistantId: assistantId ?? null,
  }).catch((error) => {
    logger.warn('MCP pre-warm failed', error)
  })
}

/** Tests only: forget earlier pre-warms. */
export function resetMcpPrewarmForTests(): void {
  lastPrewarm.clear()
}
