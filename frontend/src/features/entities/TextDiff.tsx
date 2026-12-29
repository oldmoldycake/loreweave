import { useMemo } from 'react'
import { diffText } from './textDiff'

const ADDED = 'rounded-xs bg-primary/15 text-ink decoration-primary underline underline-offset-3'
const REMOVED = 'rounded-xs bg-danger/10 text-ink-muted decoration-danger line-through'

/** Line breaks can't be seen, unless something stands for them. */
const visible = (text: string) => (text.trim() === '' ? text.replaceAll('\n', '↵\n') : text)

/** A text with what was taken out and what was put in, both in place. */
export function TextDiff({ before, after }: { before: string; after: string }) {
  const pieces = useMemo(() => diffText(before, after), [before, after])
  return (
    <div className="text-sm break-words whitespace-pre-wrap text-ink">
      {pieces.map((piece, i) => {
        if (piece.kind === 'added')
          return <ins key={i} className={ADDED}>{visible(piece.text)}</ins>
        if (piece.kind === 'removed')
          return <del key={i} className={REMOVED}>{visible(piece.text)}</del>
        if (piece.kind === 'skipped')
          return (
            <span key={i} className="my-2 block text-xs text-ink-faint">
              ⋯ unchanged text ⋯
            </span>
          )
        return <span key={i}>{piece.text}</span>
      })}
    </div>
  )
}
