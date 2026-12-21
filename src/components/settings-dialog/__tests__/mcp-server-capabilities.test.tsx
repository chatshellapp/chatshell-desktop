import { describe, it, expect, beforeAll, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import i18n from '@/lib/i18n'
import { McpServerCapabilities } from '@/components/settings-dialog/mcp-server-capabilities'
import type { McpServerFeatures } from '@/types'

const tools = [{ name: 'search', description: 'Search the docs' }]
const features: McpServerFeatures = {
  resources: [{ uri: 'docs://readme', name: 'readme', description: 'The readme' }],
  resource_templates: [{ uri_template: 'docs://page/{id}', name: 'page' }],
  prompts: [
    {
      name: 'summarize',
      description: 'Summarize a page',
      arguments: [
        { name: 'page', required: true },
        { name: 'style', required: false },
      ],
    },
  ],
}

describe('McpServerCapabilities', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en')
  })

  it('summarizes every kind the server offers', () => {
    render(
      <McpServerCapabilities
        tools={tools}
        features={features}
        expanded={false}
        onToggle={() => {}}
      />
    )
    expect(
      screen.getByRole('button', {
        name: '1 tool · 1 resource · 1 resource template · 1 prompt',
      })
    ).toHaveAttribute('aria-expanded', 'false')
  })

  it('uses the plural form for counts other than one', () => {
    render(
      <McpServerCapabilities
        tools={[...tools, { name: 'fetch' }]}
        features={{ ...features, prompts: [] }}
        expanded={false}
        onToggle={() => {}}
      />
    )
    expect(
      screen.getByRole('button', { name: '2 tools · 1 resource · 1 resource template' })
    ).toBeInTheDocument()
  })

  it('lists tools, resources, templates and prompts when expanded', () => {
    render(<McpServerCapabilities tools={tools} features={features} expanded onToggle={() => {}} />)
    for (const heading of ['Tools', 'Resources', 'Resource templates', 'Prompts']) {
      expect(screen.getByText(heading)).toBeInTheDocument()
    }
    expect(screen.getByText('docs://readme')).toBeInTheDocument()
    expect(screen.getByText('docs://page/{id}')).toBeInTheDocument()
    expect(screen.getByText('Arguments: page*, style')).toBeInTheDocument()
    expect(screen.getByText('Summarize a page')).toBeInTheDocument()
  })

  it('shows only tools until the other features are listed, and toggles', () => {
    const onToggle = vi.fn()
    render(<McpServerCapabilities tools={tools} expanded={false} onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('button', { name: '1 tool' }))
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it('renders nothing for a server that offers nothing', () => {
    const { container } = render(
      <McpServerCapabilities
        tools={[]}
        features={{ resources: [], resource_templates: [], prompts: [] }}
        expanded
        onToggle={() => {}}
      />
    )
    expect(container).toBeEmptyDOMElement()
  })
})
