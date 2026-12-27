import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import i18n from '@/lib/i18n'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { GenerationSpeed } from '@/types/generated/GenerationSpeed'
import { GenerationSpeedLabel } from '../GenerationSpeedLabel'

void i18n

function renderLabel(speed: GenerationSpeed) {
  return render(
    <TooltipProvider>
      <GenerationSpeedLabel speed={speed} />
    </TooltipProvider>
  )
}

describe('GenerationSpeedLabel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('shows tokens per second and time to first token', () => {
    renderLabel({
      output_tokens: 512,
      generation_ms: 12_100,
      first_token_ms: 1200,
      estimated: false,
    })
    const label = document.querySelector('[data-generation-speed]')
    expect(label?.textContent).toBe('42.3 tok/s·1.2 s to first token')
  })

  it('marks an estimated speed and leaves out an unknown first token', () => {
    renderLabel({ output_tokens: 100, generation_ms: 2000, estimated: true })
    expect(screen.getByText('~50.0 tok/s')).toBeTruthy()
    expect(screen.queryByText(/to first token/)).toBeNull()
  })

  it('shows nothing when nothing was timed', () => {
    const { container } = renderLabel({ output_tokens: 0, generation_ms: 0, estimated: false })
    expect(container.textContent).toBe('')
  })
})
