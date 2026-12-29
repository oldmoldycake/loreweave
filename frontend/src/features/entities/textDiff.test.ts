import { describe, expect, it } from 'vitest'
import { diffText, type DiffPiece } from './textDiff'

const SIGNS: Record<DiffPiece['kind'], string> = { same: '', added: '+', removed: '-', skipped: '…' }

/** "The [-old][+new] king" */
const show = (before: string, after: string) =>
  diffText(before, after)
    .map((p) => (p.kind === 'same' ? p.text : `[${SIGNS[p.kind]}${p.text}]`))
    .join('')

describe('diffText', () => {
  it('marks what was put in and what was taken out', () => {
    expect(show('The old king.', 'The new king.')).toBe('The [-old][+new] king.')
    expect(show('A hobbit.', 'A brave hobbit.')).toBe('A [+brave ]hobbit.')
    expect(show('', 'A hobbit.')).toBe('[+A hobbit.]')
    expect(show('Same.', 'Same.')).toBe('Same.')
  })

  it('shows a rewritten phrase as one, not word by word', () => {
    expect(show('He left the Shire.', 'He fled from Mordor.')).toBe(
      'He [-left the Shire][+fled from Mordor].',
    )
  })

  it('keeps added words apart that were put in at different places', () => {
    expect(show('the king', 'the old king of')).toBe('the [+old ]king[+ of]')
  })

  it('shows line breaks that were added', () => {
    expect(show('One. Two.', 'One.\n\nTwo.')).toBe('One.[- ][+\n\n]Two.')
  })

  it('leaves out long stretches without a change, but not what is around it', () => {
    const long = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ')
    const pieces = diffText(`${long} old ${long}`, `${long} new ${long}`)
    expect(pieces.map((p) => p.kind)).toEqual([
      'skipped', 'same', 'removed', 'added', 'same', 'skipped',
    ])
    expect(pieces[1].text).toMatch(/^word\d+ .* word399 $/)
    expect(pieces[1].text.length).toBeLessThanOrEqual(200)
    expect(pieces[4].text).toMatch(/^ word0 .* word\d+$/)
  })

  it('gives up on comparing two long texts that have nothing in common', () => {
    const words = (prefix: string) =>
      Array.from({ length: 30_000 }, (_, i) => `${prefix}${i}`).join(' ')
    const started = performance.now()
    const pieces = diffText(words('a'), words('b'))
    expect(performance.now() - started).toBeLessThan(5000)
    expect(pieces).toEqual([
      { kind: 'removed', text: words('a') },
      { kind: 'added', text: words('b') },
    ])
  })
})
