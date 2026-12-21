import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { ToolCallPreview } from '@/components/attachment-preview/tool-call-preview'
import { useSiteIconStore } from '@/stores/siteIconStore'
import type { ToolCall } from '@/types'

const ICON = 'data:image/png;base64,iVBORw0KGgo='

function makeToolCall(tool_name: string, tool_input: string, tool_output?: string): ToolCall {
  return {
    id: 'tc-1',
    message_id: 'm-1',
    call_id: null,
    tool_name,
    tool_input,
    tool_output,
    status: 'success',
    display_order: 0,
    created_at: '2026-01-01T00:00:00Z',
  }
}

function headerIcon(container: HTMLElement) {
  return container.querySelector('button > :first-child')
}

describe('site icons on web tool calls', () => {
  beforeEach(() => {
    useSiteIconStore.setState({ icons: {} })
    vi.mocked(invoke).mockReset()
  })

  it('shows the globe until the page icon loads, then the icon and page title', async () => {
    let resolveIcon: (value: string) => void = () => {}
    vi.mocked(invoke).mockImplementation(
      () => new Promise((resolve) => (resolveIcon = resolve as (value: string) => void))
    )
    const { container } = render(
      <ToolCallPreview
        toolCall={makeToolCall(
          'web_fetch',
          '{"url":"https://docs.rs/serde/latest"}',
          JSON.stringify('# Serde docs\n\n**URL:** https://docs.rs/serde/latest\n')
        )}
      />
    )
    expect(headerIcon(container)?.getAttribute('class')).toContain('lucide-globe')
    expect(screen.getByText('Serde docs')).toBeInTheDocument()
    expect(invoke).toHaveBeenCalledWith('resolve_site_icon', { url: 'https://docs.rs' })

    await act(async () => resolveIcon(ICON))
    expect(headerIcon(container)?.tagName.toLowerCase()).toBe('img')
    expect(headerIcon(container)?.getAttribute('src')).toBe(ICON)
  })

  it('shows the search engine icon once the search names its engine', async () => {
    vi.mocked(invoke).mockResolvedValue(ICON)
    const { container } = render(
      <ToolCallPreview
        toolCall={makeToolCall(
          'web_search',
          '{"query":"rust"}',
          '{"query":"rust","engine":"DuckDuckGo","results":[]}'
        )}
      />
    )
    await act(async () => {})
    expect(invoke).toHaveBeenCalledWith('resolve_site_icon', { url: 'https://duckduckgo.com' })
    expect(headerIcon(container)?.getAttribute('src')).toBe(ICON)
  })

  it('keeps the magnifier when the site has no icon', async () => {
    vi.mocked(invoke).mockResolvedValue(null)
    const { container } = render(
      <ToolCallPreview
        toolCall={makeToolCall('web_search', '{"query":"rust"}', '{"engine":"Bing","results":[]}')}
      />
    )
    await act(async () => {})
    expect(headerIcon(container)?.getAttribute('class')).toContain('lucide-search')
  })
})
