import { describe, it, expect } from 'vitest'
import { citationSources, linkCitations, type CitationSource } from '@/lib/citations'

const source = (id: string, url: string): CitationSource => ({ id, title: `Title ${id}`, url })

describe('linkCitations', () => {
  it('numbers markers by first appearance of each source URL', () => {
    const sources = [
      source('a1', 'https://a.example/'),
      source('b2', 'https://b.example/x (y)'),
      // Another part of the same page: same number.
      source('a9', 'https://a.example/'),
    ]
    expect(
      linkCitations('B says so. [cite:b2] A agrees.[cite:a1][cite:a9] Gone [cite:zz]!', sources)
    ).toBe(
      'B says so. [[1]](https://b.example/x%20%28y%29) A agrees.[[2]](https://a.example/)' +
        '[[2]](https://a.example/) Gone !'
    )
  })

  it('leaves fenced code and malformed markers alone', () => {
    const sources = [source('a1', 'https://a.example/')]
    expect(
      linkCitations('```\n[cite:a1]\n```\nSee [cite:a1] and [cite:bad id] and [cite:a1', sources)
    ).toBe('```\n[cite:a1]\n```\nSee [[1]](https://a.example/) and [cite:bad id] and [cite:a1')
    expect(linkCitations('no markers', sources)).toBe('no markers')
  })
})

describe('citationSources', () => {
  it('reads search JSON and fetch reports, ignoring the rest', () => {
    const search = JSON.stringify({
      query: 'q',
      engine: 'Bing',
      results: [
        { id: 'a1b2c3', title: 'Rust', url: 'https://rust-lang.org/', snippet: 's' },
        { title: 'No id', url: 'https://x.example/', snippet: '' },
      ],
    })
    const fetch =
      '# Page\n\n**URL:** https://p.example/\n**Citation id:** d4e5f6\n\n---\n\n**URL:** https://ignored.example/'
    expect(
      citationSources([
        { tool_name: 'web_search', tool_output: search },
        { tool_name: 'web_fetch', tool_output: fetch },
        { tool_name: 'read', tool_output: search },
        { tool_name: 'web_search', tool_output: '## Search Results for: "q"' },
        { tool_name: 'web_fetch' },
      ])
    ).toEqual([
      { id: 'a1b2c3', title: 'Rust', url: 'https://rust-lang.org/' },
      { id: 'd4e5f6', title: 'Page', url: 'https://p.example/' },
    ])
  })
})
