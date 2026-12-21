import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { invoke } from '@tauri-apps/api/core'
import { logger } from '@/lib/logger'
import { siteOrigin } from '@/lib/site-icon'

/** A site's icon: its `data:` URL, still loading, or none to show. */
export type SiteIconState = string | 'loading' | 'none'

interface SiteIconStoreState {
  // origin -> icon state (absent until first requested)
  icons: Record<string, SiteIconState>
  /** Resolve the icon of the site `url` belongs to, once per origin. */
  requestIcon: (url: string) => void
}

export const useSiteIconStore = create<SiteIconStoreState>()(
  immer((set, get) => ({
    icons: {},

    requestIcon: (url: string) => {
      const origin = siteOrigin(url)
      if (!origin || get().icons[origin]) return
      set((draft) => {
        draft.icons[origin] = 'loading'
      })
      void (async () => {
        try {
          const dataUrl = await invoke<string | null>('resolve_site_icon', { url: origin })
          set((draft) => {
            draft.icons[origin] = dataUrl || 'none'
          })
        } catch (error) {
          logger.warn('[siteIconStore] Failed to resolve site icon:', error)
          set((draft) => {
            draft.icons[origin] = 'none'
          })
        }
      })()
    },
  }))
)
