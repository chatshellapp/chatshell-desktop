import { describe, it, expect } from 'vitest'
import { reuseUnchanged } from '../actions'
import type { Conversation } from '@/types'

const TS = '2026-12-12T00:00:00Z'
const conv = (id: string, overrides: Partial<Conversation> = {}): Conversation => ({
  id,
  title: `Title ${id}`,
  created_at: TS,
  updated_at: TS,
  ...overrides,
})

describe('reuseUnchanged', () => {
  it('keeps the previous array when the reload changed nothing', () => {
    const previous = [conv('a'), conv('b')]
    expect(reuseUnchanged(previous, [conv('a'), conv('b')])).toBe(previous)
  })

  it('keeps unchanged rows and takes the changed one, in the new order', () => {
    const previous = [conv('a'), conv('b'), conv('c')]
    const updated = conv('c', { last_message: 'new', updated_at: '2026-12-12T01:00:00Z' })
    const next = reuseUnchanged(previous, [updated, conv('a'), conv('b')])

    expect(next).not.toBe(previous)
    expect(next[0]).toBe(updated)
    expect(next[1]).toBe(previous[0])
    expect(next[2]).toBe(previous[1])
  })

  it('treats an added or removed field as a change', () => {
    const previous = [conv('a', { last_message: 'hi' })]
    const next = reuseUnchanged(previous, [conv('a')])
    expect(next[0]).not.toBe(previous[0])
  })

  it('reflects added and removed conversations', () => {
    const previous = [conv('a'), conv('b')]
    const added = reuseUnchanged(previous, [conv('n'), conv('a'), conv('b')])
    expect(added.map((c) => c.id)).toEqual(['n', 'a', 'b'])
    expect(added[1]).toBe(previous[0])

    const removed = reuseUnchanged(previous, [conv('b')])
    expect(removed).toEqual([previous[1]])
    expect(removed[0]).toBe(previous[1])
  })
})
