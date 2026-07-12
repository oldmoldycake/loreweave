import { describe, expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { CompletionContext } from '@codemirror/autocomplete'
import { makeWikilinkSource, wikilinkQuery } from './wikilinkCompletion'

describe('wikilinkQuery', () => {
  it('detects an open wiki-link with ≥2 typed chars', () => {
    expect(wikilinkQuery('Born in [[Th')).toEqual({ from: 10, query: 'Th' })
    expect(wikilinkQuery('[[Shire')).toEqual({ from: 2, query: 'Shire' })
  })
  it('returns null outside links, under 2 chars, after | or ]]', () => {
    expect(wikilinkQuery('plain prose')).toBeNull()
    expect(wikilinkQuery('[[T')).toBeNull()
    expect(wikilinkQuery('[[Shire|the')).toBeNull()
    expect(wikilinkQuery('[[Shire]] and')).toBeNull()
  })
})

describe('makeWikilinkSource', () => {
  const contextAt = (doc: string, pos: number) =>
    new CompletionContext(EditorState.create({ doc }), pos, false)

  it('queries the search fn and closes the link on apply', async () => {
    const search = vi.fn().mockResolvedValue(['The Shire', 'The Old Forest'])
    const source = makeWikilinkSource(search)
    const doc = 'Born in [[Th'
    const result = await source(contextAt(doc, doc.length))
    expect(search).toHaveBeenCalledWith('Th')
    expect(result).not.toBeNull()
    expect(result!.from).toBe(10) // replaces the partial after [[
    expect(result!.options.map((o) => o.label)).toEqual(['The Shire', 'The Old Forest'])
    expect(result!.options[0].apply).toBe('The Shire]]')
  })

  it('stays quiet outside wiki-links and on empty results', async () => {
    const search = vi.fn().mockResolvedValue([])
    const source = makeWikilinkSource(search)
    expect(await source(contextAt('no links here', 5))).toBeNull()
    const doc = 'Born in [[Th'
    expect(await source(contextAt(doc, doc.length))).toBeNull()
  })
})
