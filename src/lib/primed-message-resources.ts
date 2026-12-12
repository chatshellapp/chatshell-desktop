import type { MessageResources } from '@/types'

/**
 * Resources of a just-saved reply, fetched before the reply replaces the
 * live message. Without them the saved row renders once with no process
 * (raw text, no header), then again when its own fetch lands, and the fold
 * collapse plays only after that swap. `null` records a reply known to have
 * no resources.
 */
const primed = new Map<string, MessageResources | null>()

export function primeMessageResources(messageId: string, resources: MessageResources | null) {
  primed.set(messageId, resources)
}

export function peekPrimedResources(messageId: string): MessageResources | null | undefined {
  return primed.get(messageId)
}

export function takePrimedResources(messageId: string): MessageResources | null | undefined {
  const value = primed.get(messageId)
  primed.delete(messageId)
  return value
}
