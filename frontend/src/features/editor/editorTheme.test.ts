import { describe, expect, it } from 'vitest'
import { parser as baseMarkdownParser } from '@lezer/markdown'
import { highlightTree } from '@lezer/highlight'
import {
  loomHighlightStyle,
  wikilinkMarkdownExtension,
} from './editorTheme'

const parser = baseMarkdownParser.configure(wikilinkMarkdownExtension)

/** Node names in the parse tree that cover a given slice of the doc. */
function nodesOver(doc: string, needle: string): string[] {
  const from = doc.indexOf(needle)
  const to = from + needle.length
  const names: string[] = []
  parser.parse(doc).iterate({
    from,
    to,
    enter: (n: { name: string }) => {
      names.push(n.name)
    },
  })
  return names
}

/** Map each doc slice to the highlight class(es) the Loom style assigns it. */
function classesOver(doc: string, needle: string): string {
  const from = doc.indexOf(needle)
  const to = from + needle.length
  let out = ''
  highlightTree(parser.parse(doc), loomHighlightStyle, (f, t, cls) => {
    if (f >= from && t <= to) out += `${cls} `
  })
  return out.trim()
}

describe('wikilinkMarkdownExtension (parser)', () => {
  it('claims [[...]] as its own Wikilink node, not a Link', () => {
    const doc = 'See [[The Shire]] today'
    expect(nodesOver(doc, '[[The Shire]]')).toContain('Wikilink')
    expect(nodesOver(doc, '[[The Shire]]')).not.toContain('Link')
  })

  it('leaves real markdown links as Link, not Wikilink', () => {
    const doc = 'A [real link](https://example.org) here'
    expect(nodesOver(doc, '[real link](https://example.org)')).toContain('Link')
    expect(nodesOver(doc, '[real link](https://example.org)')).not.toContain(
      'Wikilink',
    )
  })

  it('ignores a single [bracket] (needs the double open/close)', () => {
    const doc = 'Not a [wikilink] here'
    expect(nodesOver(doc, '[wikilink]')).not.toContain('Wikilink')
  })

  it('spans a piped [[Target|alias]] whole', () => {
    const doc = 'x [[Rivendell|home]] y'
    expect(nodesOver(doc, '[[Rivendell|home]]')).toContain('Wikilink')
  })
})

describe('loomHighlightStyle (differentiation)', () => {
  it('assigns headings, bold, emphasis, links, and wikilinks distinct classes', () => {
    const doc = '# Title\n**bold** *em* [lnk](http://x) [[Wiki]]'
    const heading = classesOver(doc, '# Title')
    const bold = classesOver(doc, '**bold**')
    const em = classesOver(doc, '*em*')
    const link = classesOver(doc, '[lnk](http://x)')
    const wiki = classesOver(doc, '[[Wiki]]')

    // Every category is actually styled (non-empty class output).
    for (const c of [heading, bold, em, link, wiki]) expect(c).not.toBe('')

    // Wikilinks must not collapse into the ordinary-link class — that is the
    // whole point of the parser extension.
    expect(wiki).not.toBe(link)
    // And headings/bold/emphasis are each their own class too.
    expect(new Set([heading, bold, em, link]).size).toBe(4)
  })
})
