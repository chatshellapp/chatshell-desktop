import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Avatar, AvatarFallback, AvatarImage } from '../avatar'

function TestAvatar({ src }: { src: string }) {
  return (
    <Avatar>
      <AvatarImage src={src} alt="logo" />
      <AvatarFallback>M</AvatarFallback>
    </Avatar>
  )
}

describe('AvatarImage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows an already loaded logo on mount instead of the fallback', () => {
    // A decoded image: Radix reports it loaded on its first render
    class LoadedImage {
      src = ''
      complete = true
      naturalWidth = 16
      addEventListener() {}
      removeEventListener() {}
    }
    vi.stubGlobal('Image', LoadedImage)
    const first = render(<TestAvatar src="/logo-a.png" />)
    expect(screen.getByRole('img', { name: 'logo' })).toBeTruthy()
    first.unmount()

    // A fresh Image that has not loaded yet: Radix alone would show "M"
    class PendingImage {
      src = ''
      complete = false
      naturalWidth = 0
      addEventListener() {}
      removeEventListener() {}
    }
    vi.stubGlobal('Image', PendingImage)
    render(<TestAvatar src="/logo-a.png" />)
    const img = screen.getByRole('img', { name: 'logo' })
    expect(img.hasAttribute('data-avatar-loaded')).toBe(true)
  })

  it('leaves a source that never loaded to Radix', () => {
    class PendingImage {
      src = ''
      complete = false
      naturalWidth = 0
      addEventListener() {}
      removeEventListener() {}
    }
    vi.stubGlobal('Image', PendingImage)
    render(<TestAvatar src="/logo-b.png" />)
    expect(screen.queryByRole('img', { name: 'logo' })).toBeNull()
    expect(screen.getByText('M')).toBeTruthy()
  })
})
