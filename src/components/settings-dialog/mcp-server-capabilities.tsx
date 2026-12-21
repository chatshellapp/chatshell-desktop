import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import type { McpToolInfo } from '@/stores/mcpStore'
import type { McpServerFeatures } from '@/types'

interface McpServerCapabilitiesProps {
  tools: McpToolInfo[]
  /** Absent until the server's resources and prompts have been listed. */
  features?: McpServerFeatures
  expanded: boolean
  onToggle: () => void
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-2xs font-medium uppercase tracking-wider text-muted-foreground/70">
        {title}
      </p>
      {children}
    </div>
  )
}

function Item({
  name,
  detail,
  description,
}: {
  name: string
  detail?: string | null
  description?: string | null
}) {
  return (
    <div className="text-xs">
      <span className="font-mono font-medium text-foreground">{name}</span>
      {detail && (
        <span className="block font-mono text-muted-foreground/70 truncate">{detail}</span>
      )}
      {description && <p className="text-muted-foreground mt-0.5 line-clamp-2">{description}</p>}
    </div>
  )
}

/**
 * What a connected MCP server offers: tools, resources, resource templates
 * and prompts. Collapsed it reads as counts ("5 tools · 1 resource");
 * expanded it lists each kind under its own heading.
 */
export function McpServerCapabilities({
  tools,
  features,
  expanded,
  onToggle,
}: McpServerCapabilitiesProps) {
  const { t } = useTranslation('settings')
  const resources = features?.resources ?? []
  const templates = features?.resource_templates ?? []
  const prompts = features?.prompts ?? []

  const counts = [
    [tools.length, 'mcpToolsCount'],
    [resources.length, 'mcpResourcesCount'],
    [templates.length, 'mcpResourceTemplatesCount'],
    [prompts.length, 'mcpPromptsCount'],
  ] as const
  const summary = counts
    .filter(([count]) => count > 0)
    .map(([count, key]) => t(key, { count }))
    .join(' · ')
  if (!summary) return null

  return (
    <div className="border-t pt-2 mt-1">
      <button
        type="button"
        aria-expanded={expanded}
        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors w-full"
        onClick={onToggle}
      >
        <ChevronDown
          className={`h-3.5 w-3.5 transition-transform ${expanded ? '' : '-rotate-90'}`}
        />
        {summary}
      </button>
      {expanded && (
        <div className="mt-2 space-y-3 pl-5">
          {tools.length > 0 && (
            <Section title={t('mcpToolsHeading')}>
              {tools.map((tool) => (
                <Item key={tool.name} name={tool.name} description={tool.description} />
              ))}
            </Section>
          )}
          {resources.length > 0 && (
            <Section title={t('mcpResourcesHeading')}>
              {resources.map((resource) => (
                <Item
                  key={resource.uri}
                  name={resource.name}
                  detail={resource.uri}
                  description={resource.description}
                />
              ))}
            </Section>
          )}
          {templates.length > 0 && (
            <Section title={t('mcpResourceTemplatesHeading')}>
              {templates.map((template) => (
                <Item
                  key={template.uri_template}
                  name={template.name}
                  detail={template.uri_template}
                  description={template.description}
                />
              ))}
            </Section>
          )}
          {prompts.length > 0 && (
            <Section title={t('mcpPromptsHeading')}>
              {prompts.map((prompt) => (
                <Item
                  key={prompt.name}
                  name={prompt.name}
                  detail={
                    prompt.arguments.length > 0
                      ? t('mcpPromptArguments', {
                          args: prompt.arguments
                            .map((a) => (a.required ? `${a.name}*` : a.name))
                            .join(', '),
                        })
                      : null
                  }
                  description={prompt.description ?? prompt.title}
                />
              ))}
            </Section>
          )}
        </div>
      )}
    </div>
  )
}
