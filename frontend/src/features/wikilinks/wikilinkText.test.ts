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
  it('collapses internal whitespace in the target, matching the backend parser, so the href resolves the same entity regardless of stray spacing', () => {
    expect(preprocessWikilinks('[[The  Shire]]')).toBe('[The Shire](wikilink:The%20Shire)')
    expect(preprocessWikilinks('[[The\nShire]]')).toBe('[The Shire](wikilink:The%20Shire)')
  })
  it("collapses the codepoints where Python's \\s and JS's \\s disagree (NEL, BOM) identically to the backend parser", () => {
    // Python's \s matches NEL (U+0085) but JS's does not; JS's \s matches
    // BOM/ZWNBSP (U+FEFF) but Python's does not. Both engines must collapse
    // both, or a target normalizes on one side of the resolver and not the
    // other (see backend test_parse_collapses_whitespace_parity_with_frontend).
    // Built via String.fromCodePoint (rather than the raw characters) so
    // the source file holds only printable ASCII.
    const nel = String.fromCodePoint(0x85)
    const bom = String.fromCodePoint(0xfeff)
    expect(preprocessWikilinks(`[[The${nel}Shire]]`)).toBe('[The Shire](wikilink:The%20Shire)')
    expect(preprocessWikilinks(`[[The${bom}Shire]]`)).toBe('[The Shire](wikilink:The%20Shire)')
  })
})

describe('wikilinkName', () => {
  it('round-trips names and rejects other hrefs', () => {
    expect(wikilinkName('wikilink:Bag%20End%20%28Hobbiton%29')).toBe('Bag End (Hobbiton)')
    expect(wikilinkName('https://example.com')).toBeNull()
  })
})
