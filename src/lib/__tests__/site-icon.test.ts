import { describe, it, expect } from 'vitest'
import { fetchOutputTitle, siteOrigin, webToolSiteUrl } from '../site-icon'

describe('siteOrigin', () => {
  it('keys http(s) URLs by origin', () => {
    expect(siteOrigin('https://Example.com:8443/a?q=1')).toBe('https://example.com:8443')
    expect(siteOrigin('file:///etc/passwd')).toBeNull()
    expect(siteOrigin('not a url')).toBeNull()
  })
})

describe('webToolSiteUrl', () => {
  it('uses the fetched page for web_fetch', () => {
    expect(webToolSiteUrl('web_fetch', '{"url":"https://docs.rs/serde"}')).toBe(
      'https://docs.rs/serde'
    )
    expect(webToolSiteUrl('web_fetch', '{"url":')).toBeNull()
    expect(webToolSiteUrl('web_fetch', '{"url":"file:///x"}')).toBeNull()
  })

  it('uses the engine that answered for web_search', () => {
    const output = '{"query":"rust","engine":"Bing","results":[]}'
    expect(webToolSiteUrl('web_search', '{}', output)).toBe('https://www.bing.com/')
    expect(webToolSiteUrl('web_search', '{}', JSON.stringify(output))).toBe('https://www.bing.com/')
    expect(webToolSiteUrl('web_search', '{}', '### 1. Rust')).toBeNull()
    expect(webToolSiteUrl('web_search', '{}')).toBeNull()
    // Still running: the preferred engine; a finished search keeps its own
    expect(webToolSiteUrl('web_search', '{}', undefined, 'yahoo')).toBe('https://search.yahoo.com/')
    expect(webToolSiteUrl('web_search', '{}', output, 'yahoo')).toBe('https://www.bing.com/')
    expect(webToolSiteUrl('bash', '{}', output)).toBeNull()
  })
})

describe('fetchOutputTitle', () => {
  it('reads the leading heading', () => {
    expect(fetchOutputTitle('# Serde docs\n\n**URL:** https://x')).toBe('Serde docs')
    expect(fetchOutputTitle(JSON.stringify('\n# Quoted\n\nbody'))).toBe('Quoted')
    expect(fetchOutputTitle('**URL:** https://x\n# Not first')).toBeNull()
    expect(fetchOutputTitle(undefined)).toBeNull()
  })
})
