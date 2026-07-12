import { describe, expect, it } from 'vitest'
import { preprocessWikilinks, wikilinkName } from './wikilinkText'

describe('preprocessWikilinks', () => {
  it('rewrites plain and aliased links to the wikilink pseudo-protocol', () => {
    expect(preprocessWikilinks('Born in [[The Shire]].')).toBe(
      'Born in [The Shire](wikilink:The%20Shire).',
    )
    expect(preprocessWikilinks('[[Samwise Gamgee|Sam]] gardens')).toBe(
      '[Sam](wikilink:Samwise%20Gamgee) gardens',
    )
  })
  it('escapes parens (markdown link killers) and keeps malformed text as-is', () => {
    expect(preprocessWikilinks('[[Bag End (Hobbiton)]]')).toBe(
      '[Bag End (Hobbiton)](wikilink:Bag%20End%20%28Hobbiton%29)',
    )
    expect(preprocessWikilinks('[[]] and [[unclosed')).toBe('[[]] and [[unclosed')
  })
})

describe('wikilinkName', () => {
  it('round-trips names and rejects other hrefs', () => {
    expect(wikilinkName('wikilink:Bag%20End%20%28Hobbiton%29')).toBe('Bag End (Hobbiton)')
    expect(wikilinkName('https://example.com')).toBeNull()
  })
})
