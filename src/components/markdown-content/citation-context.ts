import { createContext } from 'react'
import type { CitationSource } from '@/lib/citations'

/**
 * The citation sources of the reply being rendered. `MarkdownContent` turns
 * `[cite:id]` markers into links when a reply provides them.
 */
export const CitationSourcesContext = createContext<CitationSource[] | null>(null)
