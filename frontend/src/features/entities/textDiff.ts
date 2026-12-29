import { diffLines, diffWordsWithSpace } from 'diff'

export interface DiffPiece {
  kind: 'same' | 'added' | 'removed' | 'skipped'
  text: string
}

/** How much unchanged text to show around a change. */
const CONTEXT = 200
/** For each way of comparing. Two long texts with nothing in common take the
 * most time; those are shown as all of the one, then all of the other. */
const TIMEOUT_MS = 500

/** What changed between two texts, word by word. Long stretches without a
 * change are left out, as a `skipped` piece. */
export function diffText(before: string, after: string): DiffPiece[] {
  const options = { timeout: TIMEOUT_MS }
  const changes =
    diffWordsWithSpace(before, after, options) ?? diffLines(before, after, options)
  const pieces: DiffPiece[] = changes
    ? changes.map((c) => ({
        kind: c.added ? 'added' : c.removed ? 'removed' : 'same',
        text: c.value,
      }))
    : [
        { kind: 'removed', text: before },
        { kind: 'added', text: after },
      ]
  return shorten(joinWords(pieces))
}

/** Of a phrase that was replaced by another, only the spaces are the same.
 * Reads better as one phrase out and one in than as every word by itself. */
function joinWords(pieces: DiffPiece[]): DiffPiece[] {
  const out: DiffPiece[] = []
  let i = 0
  while (i < pieces.length) {
    let end = i
    if (pieces[i].kind !== 'same') {
      while (
        end + 1 < pieces.length &&
        (pieces[end + 1].kind !== 'same' ||
          (/^[ \t]+$/.test(pieces[end + 1].text) && end + 2 < pieces.length))
      )
        end++
    }
    const run = pieces.slice(i, end + 1)
    const without = (kind: DiffPiece['kind']) =>
      run.filter((p) => p.kind !== kind).map((p) => p.text).join('')
    if (run.some((p) => p.kind === 'added') && run.some((p) => p.kind === 'removed'))
      out.push(
        { kind: 'removed', text: without('added') },
        { kind: 'added', text: without('removed') },
      )
    else out.push(...run)
    i = end + 1
  }
  return out
}

function shorten(pieces: DiffPiece[]): DiffPiece[] {
  return pieces.flatMap((piece, i) => {
    const head = i === 0 ? '' : piece.text.slice(0, CONTEXT).replace(/\S*$/, '')
    const tail =
      i === pieces.length - 1 ? '' : piece.text.slice(-CONTEXT).replace(/^\S*/, '')
    if (piece.kind !== 'same' || piece.text.length < 3 * CONTEXT) return [piece]
    const kept: DiffPiece[] = [
      { kind: 'same', text: head.trimEnd() },
      { kind: 'skipped', text: '' },
      { kind: 'same', text: tail.trimStart() },
    ]
    return kept.filter((p) => p.kind === 'skipped' || p.text !== '')
  })
}
