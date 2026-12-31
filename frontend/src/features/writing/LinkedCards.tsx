import {
  memo,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEventHandler,
  type RefObject,
} from 'react'
import { Link } from 'react-router'
import type { EntityTypeOut } from '../../api/generated/types.gen'
import EntityPicture from '../cloth/EntityPicture'
import type { Mood } from '../moods/moods'
import { foldName } from '../wikilinks/wikilinkText'
import type { EntityDraft } from './draft'
import { useLinkedEntities, type LinkedEntity } from './useLinkedEntities'

// Where the cards stand beside the sheet: `min-[1180px]`.
const BESIDE_SHEET = '(width >= 1180px)'
const LESS_MOTION = '(prefers-reduced-motion: reduce)'

const PAUSE = 300 // ms without another change
const GAP = 14 // px between two cards, and from a card's top down to its link
const MOTION = { duration: 350, easing: 'ease' }

interface Place {
  y: number // from the top of the first line on the sheet
  motion?: Animation
}

/** The entities that the story links to, each beside its first link, or below
 * the story where there's no room for that. Nothing here changes while someone
 * types. */
export default function LinkedCards({
  worldId,
  entityId,
  mood,
  types,
  links,
  draft,
  above,
  onFocus,
}: {
  worldId: string
  /** The one being written. It gets no card. */
  entityId: string | undefined
  mood: Mood
  types: EntityTypeOut[]
  /** `top` is in px from the top of the story. */
  links: { name: string; top: number }[]
  /** Another one with everything that someone types. */
  draft: EntityDraft
  /** What stands above the story. It ends where the story begins. */
  above: RefObject<HTMLElement | null>
  onFocus?: FocusEventHandler
}) {
  const changing = useIsChanging(draft)
  const shown = useAtRest(links, changing)
  const names = useMemo(() => shown.map(({ name }) => name), [shown])
  const entities = useAtRest(useLinkedEntities(worldId, names), changing)
  const cards = useMemo(() => {
    const byName = new Map(entities.map((entity) => [foldName(entity.name), entity]))
    return shown.flatMap(({ name, top }) => {
      const entity = byName.get(foldName(name))
      return entity && entity.id !== entityId ? [{ entity, top }] : []
    })
  }, [shown, entities, entityId])
  const ids = cards.map(({ entity }) => entity.id).join()

  const box = useRef<HTMLElement>(null)
  const placed = useRef(new Map<string, Place>())

  /** Puts each card beside its link, or below the card before it. */
  function place(glide: boolean) {
    const before = placed.current
    placed.current = new Map()
    if (!box.current || !window.matchMedia(BESIDE_SHEET).matches) return

    // First everything is measured, then written, and then set in motion: taking
    // turns would cost a layout for each card.
    const items = [...box.current.querySelectorAll('li')]
    const heights = items.map((item) => item.offsetHeight)
    const start = above.current!.offsetHeight - GAP
    const boxTop = box.current.getBoundingClientRect().top
    const isInSight = (top: number, bottom: number) =>
      boxTop + bottom > 0 && boxTop + top < window.innerHeight
    const moves = glide && !window.matchMedia(LESS_MOTION).matches
    const motions: (() => void)[] = []
    let focused: Element | undefined

    let next = 0
    cards.forEach(({ entity, top }, i) => {
      const y = Math.max(next, start + top)
      next = y + heights[i] + GAP
      const was = before.get(entity.id)
      const now: Place = was?.y === y ? was : { y }
      placed.current.set(entity.id, now)
      if (now === was) return

      was?.motion?.cancel()
      items[i].style.translate = `0 ${y}px`
      const from = was?.y ?? y
      if (moves && isInSight(Math.min(from, y), Math.max(from, y) + heights[i])) {
        const change = was ? { translate: [`0 ${from}px`, `0 ${y}px`] } : { opacity: [0, 1] }
        motions.push(() => (now.motion = items[i].animate?.(change, MOTION)))
      }
      if (!glide && items[i].matches(':focus-within') && isInSight(from, from + heights[i]))
        focused = items[i]
    })
    box.current.style.height = `${next - GAP}px`
    motions.forEach((begin) => begin())

    // With Tab the page jumps to a card far down, and only then the editor
    // measures the text there, which can take the card thousands of px away.
    focused?.scrollIntoView({ block: 'nearest' })
  }

  // Only for text that someone typed, and for a card that came or went, do they
  // glide. The editor also corrects places far away when one scrolls there, and
  // it's the text that jumps then.
  const last = useRef({ draft, ids })
  useLayoutEffect(() => {
    if (changing) return
    place(last.current.draft !== draft || last.current.ids !== ids)
    last.current = { draft, ids }
  })

  // The window gets narrower, or the font of the title comes in late.
  const follow = useEffectEvent(() => {
    if (!changing) place(false)
  })
  useEffect(() => {
    if (!ids || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => follow())
    for (const element of [above.current!, ...box.current!.querySelectorAll('li')])
      observer.observe(element)
    return () => observer.disconnect()
  }, [ids, above])

  if (cards.length === 0) return null
  return (
    <section
      ref={box}
      onFocus={onFocus}
      aria-label="Linked in this story"
      className="mt-12 min-[1180px]:pointer-events-none min-[1180px]:relative min-[1180px]:left-full min-[1180px]:mt-0 min-[1180px]:ml-[calc(var(--pad)+24px)] max-[1180px]:h-auto! min-[1180px]:w-[272px] min-[1180px]:[grid-area:1/1]"
    >
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))] gap-3 min-[1180px]:block">
        {cards.map(({ entity }) => (
          <li
            key={entity.id}
            className="scroll-mt-20 scroll-mb-6 min-[1180px]:absolute min-[1180px]:inset-x-0 min-[1180px]:top-0 max-[1180px]:translate-none!"
          >
            <Card
              worldId={worldId}
              entity={entity}
              type={types.find((type) => type.id === entity.entity_type_id)}
              mood={mood}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Not drawn again with every letter that someone types. */
const Card = memo(function Card({
  worldId,
  entity,
  type,
  mood,
}: {
  worldId: string
  entity: LinkedEntity
  type: EntityTypeOut | undefined
  mood: Mood
}) {
  const uid = useId()
  return (
    <Link
      to={`/worlds/${worldId}/entities/${entity.id}`}
      aria-labelledby={`${uid}-name`}
      aria-describedby={`${uid}-about`}
      // The outline lies on the card: the cloth around it can have any color.
      className="pointer-events-auto grid h-full scroll-mt-20 scroll-mb-6 grid-cols-[72px_minmax(0,1fr)] items-start gap-3 rounded bg-surface p-2.5 shadow-[0_6px_18px_rgb(0_0_0/0.28)] transition-[background-color] hover:bg-[color-mix(in_oklab,var(--color-surface)_88%,var(--color-ink))] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
    >
      <EntityPicture
        worldId={worldId}
        entity={entity}
        type={type}
        mood={mood}
        className="h-[88px] w-[72px] rounded-xs"
      />
      <span>
        <span
          id={`${uid}-name`}
          className="line-clamp-3 leading-tight font-semibold text-ink wrap-anywhere"
        >
          {entity.name}
        </span>
        <span
          id={`${uid}-about`}
          className="mt-1 line-clamp-3 text-sm leading-[1.4] text-ink-muted wrap-anywhere"
        >
          {entity.summary.trim() || type?.name}
        </span>
      </span>
    </Link>
  )
})

/** Whether there was another value a moment ago. */
function useIsChanging(value: object) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const later = setTimeout(() => setSettled(value), PAUSE)
    return () => clearTimeout(later)
  }, [value])
  return settled !== value
}

/** While `changing`, the value from before that. */
function useAtRest<T>(value: T, changing: boolean): T {
  const kept = useRef(value)
  useLayoutEffect(() => {
    if (!changing) kept.current = value
  })
  return changing ? kept.current : value
}
