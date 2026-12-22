import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import i18n from './i18n'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Parse thinking content from streaming/complete LLM responses.
 * Supports <think>, <thinking>, and <reasoning> tags.
 * Returns both the cleaned content and any extracted thinking content.
 */
export interface ParsedThinkingContent {
  content: string
  thinkingContent: string | null
  /** True if we're currently inside an unclosed thinking tag (streaming) */
  isThinkingInProgress: boolean
}

export function parseThinkingContent(text: string): ParsedThinkingContent {
  const thinkingParts: string[] = []
  let cleanedContent = text
  let isThinkingInProgress = false

  // Patterns for complete tags (case insensitive)
  const patterns = [
    /<think>([\s\S]*?)<\/think>/gi,
    /<thinking>([\s\S]*?)<\/thinking>/gi,
    /<reasoning>([\s\S]*?)<\/reasoning>/gi,
  ]

  // Extract complete thinking blocks
  for (const pattern of patterns) {
    let match
    while ((match = pattern.exec(text)) !== null) {
      thinkingParts.push(match[1].trim())
    }
    cleanedContent = cleanedContent.replace(pattern, '')
  }

  // Check for unclosed tags (streaming in progress)
  const unclosedPatterns = [
    { open: /<think>/i, close: /<\/think>/i, tag: 'think' },
    { open: /<thinking>/i, close: /<\/thinking>/i, tag: 'thinking' },
    { open: /<reasoning>/i, close: /<\/reasoning>/i, tag: 'reasoning' },
  ]

  for (const { open, close } of unclosedPatterns) {
    const openMatch = cleanedContent.match(open)
    if (openMatch && !close.test(cleanedContent.slice(openMatch.index))) {
      // We have an unclosed tag - extract the partial content
      isThinkingInProgress = true
      const startIdx = openMatch.index! + openMatch[0].length
      const partialThinking = cleanedContent.slice(startIdx).trim()
      if (partialThinking) {
        thinkingParts.push(partialThinking)
      }
      // Remove the unclosed tag from content
      cleanedContent = cleanedContent.slice(0, openMatch.index)
    }
  }

  cleanedContent = cleanedContent.trim()

  return {
    content: cleanedContent,
    thinkingContent: thinkingParts.length > 0 ? thinkingParts.join('\n\n') : null,
    isThinkingInProgress,
  }
}

export function formatConversationTimestamp(dateString: string): string {
  const date = new Date(dateString)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMs / 3600000)
  const diffDays = Math.floor(diffMs / 86400000)

  if (diffMins < 1) return i18n.t('common:justNow')
  if (diffMins < 60) return i18n.t('common:minutesAgo', { count: diffMins })
  if (diffHours < 24) return i18n.t('common:hoursAgo', { count: diffHours })
  if (diffDays === 1) return i18n.t('common:yesterday')
  if (diffDays < 7) return i18n.t('common:daysAgo', { count: diffDays })

  return date.toLocaleDateString()
}

/** Human-readable byte size: "512 B", "1.5 KB", "12.3 MB", "1.1 GB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}
