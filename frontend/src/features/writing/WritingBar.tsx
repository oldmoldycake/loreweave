import { useEffect, useState, type MouseEvent, type Ref } from 'react'
import { Link } from 'react-router'
import { IconChevronLeft, IconEye } from '@tabler/icons-react'
import ThemeToggle from '../../components/ThemeToggle'
import { Button, LoomTooltip } from '../../components/ui'
import { countWords } from './countWords'

// The kit's buttons, as high as a finger needs. `!` where the kit has its own class.
const BUTTON = 'min-h-11 px-3! text-base! max-[701px]:px-2!'
const ICON = 'min-h-11 min-w-11 max-[701px]:min-w-9'

/** The menu over the sheet. Without `writing` there is only the way back. */
export default function WritingBar({
  worldId,
  worldName,
  fades,
  writing,
}: {
  worldId: string
  worldName: string | undefined
  /** Out of the way, where a mouse can bring it back. */
  fades: boolean
  writing?: {
    /** None yet for a new entity. */
    entityId: string | undefined
    story: string
    unsaved: boolean
    saving: boolean
    onSave: () => void
    panelId: string
    panelOpen: boolean
    details: Ref<HTMLButtonElement>
    onDetails: (event: MouseEvent<HTMLButtonElement>) => void
  }
}) {
  return (
    <div
      className={`pointer-events-auto flex h-15 shrink-0 items-center gap-1.5 border-b-3 border-hairline bg-ground px-[max(16px,2.2vw)] motion-safe:transition-opacity motion-safe:duration-700 max-[701px]:gap-0.5 ${
        fades ? '[@media(hover:hover)]:motion-safe:not-focus-within:opacity-0' : ''
      }`}
    >
      <Link
        to={`/worlds/${worldId}`}
        className="mr-auto -ml-1 flex min-h-11 min-w-0 items-center gap-1 rounded pr-1 font-display font-semibold text-ink focus-visible:outline-2 focus-visible:outline-primary"
      >
        <IconChevronLeft size={20} aria-hidden className="shrink-0" />
        <span className="truncate">{worldName ?? 'Back'}</span>
      </Link>
      {writing && <Words story={writing.story} unsaved={writing.unsaved} />}
      {writing?.entityId && (
        <LoomTooltip text="View page">
          <Link
            to={`/worlds/${worldId}/entities/${writing.entityId}`}
            aria-label="View page"
            className={`inline-flex shrink-0 items-center justify-center rounded text-ink-muted transition-colors hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${ICON}`}
          >
            <IconEye size={20} aria-hidden />
          </Link>
        </LoomTooltip>
      )}
      <ThemeToggle className={`shrink-0 ${ICON}`} />
      {writing && (
        <>
          <Button
            ref={writing.details}
            type="button"
            variant="ghost"
            className={`shrink-0 text-ink! ${BUTTON} ${writing.panelOpen ? 'bg-ink/10' : ''}`}
            aria-expanded={writing.panelOpen}
            aria-controls={writing.panelId}
            onClick={writing.onDetails}
          >
            Details
          </Button>
          {/* Wide enough for both words, so that nothing beside it moves. */}
          <Button
            type="button"
            className={`relative min-w-22 shrink-0 max-[701px]:min-w-[86px] ${BUTTON}`}
            onClick={writing.onSave}
          >
            {writing.saving ? 'Saving…' : 'Save'}
            {writing.unsaved && (
              // Where there's no room for words.
              <span className="min-[701px]:hidden">
                <span className="sr-only">, not saved yet</span>
                <span
                  aria-hidden
                  className="absolute -top-1 -right-1 size-3.5 rounded-full border-3 border-ground bg-ink"
                />
              </span>
            )}
          </Button>
        </>
      )}
    </div>
  )
}

// Counting takes a few milliseconds in a very long story, so it waits for a pause.
const PAUSE = 400

function Words({ story, unsaved }: { story: string; unsaved: boolean }) {
  const [words, setWords] = useState(() => countWords(story))
  useEffect(() => {
    const later = setTimeout(() => setWords(countWords(story)), PAUSE)
    return () => clearTimeout(later)
  }, [story])
  return (
    <p className="mr-2 shrink-0 text-sm text-ink-muted tabular-nums max-[701px]:hidden">
      {words} {words === 1 ? 'word' : 'words'}, {unsaved ? 'not saved yet' : 'saved'}
    </p>
  )
}
