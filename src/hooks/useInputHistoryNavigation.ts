import type React from 'react'
import { useEffect, useRef } from 'react'

interface UseInputHistoryNavigationOptions {
  input: string
  setInput: (text: string) => void
  /** Earlier inputs, newest first */
  history: string[]
}

/**
 * Terminal-style recall of earlier inputs with ArrowUp/ArrowDown. Browsing
 * starts only from an empty input so multiline cursor movement keeps
 * working; while browsing, Up/Down keep navigating and Down past the newest
 * entry returns to the empty input.
 *
 * Returns a key handler that reports whether it handled the key.
 */
export function useInputHistoryNavigation({
  input,
  setInput,
  history,
}: UseInputHistoryNavigationOptions) {
  // Index into history while browsing; null when composing normally
  const historyIndexRef = useRef<number | null>(null)

  // Any edit that diverges from the recalled entry exits history browsing.
  // Also handles a shrinking history (cap eviction) via undefined compare.
  useEffect(() => {
    const index = historyIndexRef.current
    if (index !== null && input !== history[index]) {
      historyIndexRef.current = null
    }
  }, [input, history])

  const recall = (textarea: HTMLTextAreaElement, index: number) => {
    historyIndexRef.current = index
    setInput(history[index])
    // Move cursor to the end after the value swap
    const end = history[index].length
    setTimeout(() => {
      textarea.selectionStart = textarea.selectionEnd = end
    }, 0)
  }

  const handleHistoryKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return false
    const index = historyIndexRef.current

    if (e.key === 'ArrowUp') {
      if ((input === '' || index !== null) && history.length > 0) {
        const next = index === null ? 0 : Math.min(index + 1, history.length - 1)
        if (next !== index) {
          e.preventDefault()
          recall(e.currentTarget, next)
        }
      }
      return true
    }

    if (e.key === 'ArrowDown') {
      if (index !== null) {
        e.preventDefault()
        if (index > 0) {
          recall(e.currentTarget, index - 1)
        } else {
          historyIndexRef.current = null
          setInput('')
        }
      }
      return true
    }

    return false
  }

  return { handleHistoryKeyDown }
}
