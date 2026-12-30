import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import {
  getWorldOptions,
  listEntitiesOptions,
  listEntityTypesOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import type { EntityOut, EntityTypeListItem, WorldOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  buttonClasses,
  LinkButton,
  PageError,
  Skeleton,
  SkeletonShell,
} from '../../components/ui'
import { useStartAtTop } from '../../components/useStartAtTop'
import Cloth from '../cloth/Cloth'
import EntityPicture from '../cloth/EntityPicture'
import { HILL_FROM } from '../cloth/paint'
import { palette, typeColor } from '../cloth/palettes'
import { useClothWorld } from '../cloth/useClothWorld'
import type { ClothWorld } from '../cloth/weave'
import { useIsNight } from '../moods/useIsNight'
import { formatRelativeTime } from './relativeTime'
import { worldCoverThumbUrl } from './urls'
import { useWorldRole } from './useWorldRole'

// The five entities touched last, via the same `sort: 'updated'` the entity
// browser exposes as "Recently edited".
const RECENT_LIMIT = 5

const HEADING =
  'font-title text-[length:calc(30px*var(--title-scale)+4px)] leading-[1.1] text-ink wrap-anywhere'

// In the grid of pictures. On a phone the first is as wide as the page.
const SHAPE = 'aspect-[4/5]'
const FIRST = 'max-[701px]:col-span-2'
const FIRST_SHAPE = 'aspect-video min-[701px]:aspect-[4/5]'

/** A world's home, like a title screen: its name over its cloth, and one button
 * that leads straight back to writing. */
export default function WorldDashboardPage() {
  useStartAtTop()
  const { worldId } = useParams()
  const path = { world_id: worldId! }
  const world = useQuery(getWorldOptions({ path }))
  const recent = useQuery(
    listEntitiesOptions({ path, query: { sort: 'updated', limit: RECENT_LIMIT } }),
  )
  const types = useQuery(listEntityTypesOptions({ path }))
  const { world: woven } = useClothWorld(worldId!)

  if (!world.data)
    return world.isError ? (
      <PageError message={errorDetail(world.error, 'World not found')} />
    ) : (
      <SkeletonShell />
    )

  const { description, entity_count: count } = world.data
  const pitch = startOf(description)
  // The list says it best. Without one, the world's own count does.
  const empty = recent.data ? recent.data.items.length === 0 : count === 0

  return (
    <>
      <Hero
        world={world.data}
        woven={woven}
        pitch={pitch}
        empty={empty}
        latest={recent.data?.items[0]}
        loading={recent.isPending}
      />
      <div className="mx-auto max-w-[1320px] space-y-11 px-[max(16px,5vw)] pt-14 pb-16">
        {!empty && !recent.isLoadingError && (
          <section>
            <h2 className={`mb-[18px] ${HEADING}`}>Recently edited</h2>
            <ul className="grid grid-cols-2 gap-[18px] min-[701px]:grid-cols-5">
              {recent.data
                ? recent.data.items.map((entity, i) => (
                    <Recent
                      key={entity.id}
                      world={world.data}
                      entity={entity}
                      type={types.data?.find((t) => t.id === entity.entity_type_id)}
                      first={i === 0}
                    />
                  ))
                : Array.from({ length: Math.min(count, RECENT_LIMIT) }, (_, i) => (
                    // With room for a name and a type below the picture.
                    <li key={i} className={`pb-14 ${i === 0 ? FIRST : ''}`}>
                      <Skeleton className={`w-full ${i === 0 ? FIRST_SHAPE : SHAPE}`} />
                    </li>
                  ))}
            </ul>
          </section>
        )}
        <section>
          <div className="mb-2 flex flex-wrap items-baseline gap-x-4">
            <h2 className={HEADING}>In this world</h2>
            <p className="text-ink-muted tabular-nums">
              {count} {count === 1 ? 'entity' : 'entities'}
            </p>
          </div>
          <Holds world={world.data} types={types.data ?? []} />
        </section>
        {pitch !== description && (
          <section>
            <h2 className={`mb-[18px] ${HEADING}`}>About this world</h2>
            <p className="max-w-[65ch] font-prose text-lg leading-relaxed whitespace-pre-line wrap-anywhere">
              {description}
            </p>
          </section>
        )}
      </div>
    </>
  )
}

// About four lines under the name. A description can be 10,000 characters long.
const PITCH = 200

/** A description, or its first words if it's too long to stand under the name. */
function startOf(description: string) {
  if (description.length <= PITCH) return description
  return `${description.slice(0, PITCH).replace(/\s+\S*$/, '')}…`
}

// So many characters need three lines at most, and those fit into a low window
// with everything below them. A longer name gets as much smaller as it takes to
// need no more room than that.
const FULL_SIZE = 28

function nameSize(name: string) {
  const smaller = Math.min(1, Math.sqrt(FULL_SIZE / name.length))
  return `max(24px, clamp(48px, min(7.4vw, 12.5vh), 108px) * var(--title-scale) * ${smaller})`
}

// The ui kit's buttons, only larger, and on the smallest phones just small enough
// for two in a row. Without the kit's fade: their colors have to change in the
// same moment as the cloth behind them. `!` where the kit has its own class.
const BIG =
  'min-h-13 px-5.5! text-[17px]! transition-none! max-[360px]:px-3.5! max-[360px]:text-base!'

function Hero({
  world,
  woven,
  pitch,
  empty,
  latest,
  loading,
}: {
  world: WorldOut
  woven: ClothWorld | undefined
  pitch: string
  empty: boolean
  latest: EntityOut | undefined
  loading: boolean
}) {
  const navigate = useNavigate()
  const night = useIsNight()
  const { canEdit } = useWorldRole(world.id)
  const title = useRef<HTMLDivElement>(null)
  const [onHill, setOnHill] = useState(false)
  // Its light color is for the hill alone, so it goes when the cloth does.
  if (onHill && !woven) setOnHill(false)

  const entities = `/worlds/${world.id}/entities`
  // On the bare threads of a young world only `ink` is easy to see.
  const ring = onHill ? 'focus-visible:outline-hero!' : 'focus-visible:outline-ink!'
  // By day, `primary` is as dark as the hill.
  const main = `${BIG} ${ring} ${onHill && !night ? 'bg-hero! text-hill! hover:bg-hero/85!' : ''}`
  const label = canEdit ? 'Continue writing' : 'Read the latest'

  return (
    <header
      // Already as it will be on the cloth, so that nothing jumps when it comes.
      className={`relative flex min-h-[max(560px,100%)] items-end px-[max(16px,5vw)] pt-14 ${
        world.entity_count < HILL_FROM
          ? // The hero is taller than a low window shows: this lifts the buttons into view.
            'pb-14 [@media(max-height:599px)]:pb-[86px]'
          : 'pb-[132px] min-[701px]:pb-[max(130px,20vh)] [@media(max-height:799px)]:pb-[86px]'
      }`}
    >
      {woven && (
        <Cloth
          mood={world.mood}
          world={woven}
          cover={world.cover_status === 'ready' ? worldCoverThumbUrl(world.id) : undefined}
          title={title}
          onPainted={(painted) => setOnHill(painted.onHill)}
          onOpen={(id) => navigate(`${entities}/${id}`)}
        />
      )}
      <div
        ref={title}
        className={`relative max-w-full min-[761px]:max-w-[min(760px,52vw)] ${onHill ? 'text-hero' : 'text-ink'}`}
      >
        <h1
          className="font-title leading-[0.95] tracking-[-0.01em] text-balance wrap-anywhere"
          style={{ fontSize: nameSize(world.name) }}
        >
          {world.name}
        </h1>
        {pitch && (
          <p className="mt-[18px] max-w-[44ch] font-prose text-[19px] leading-normal text-balance wrap-anywhere">
            {pitch}
          </p>
        )}
        <div className="mt-6 flex flex-wrap gap-2.5 empty:hidden">
          {empty && canEdit && (
            <LinkButton to={`${entities}/new`} className={main}>
              Write your first entity
            </LinkButton>
          )}
          {latest && (
            <LinkButton to={`${entities}/${latest.id}${canEdit ? '/edit' : ''}`} className={main}>
              {label}
            </LinkButton>
          )}
          {!empty && loading && <ButtonPlace>{label}</ButtonPlace>}
          {!empty && canEdit && (
            <LinkButton
              to={`${entities}/new`}
              variant="secondary"
              className={`${BIG} ${ring} border-[1.5px]! border-current! text-current! ${onHill ? 'hover:bg-hero/15' : 'hover:bg-ground'}`}
            >
              New entity
            </LinkButton>
          )}
        </div>
        {!empty && (
          // Always one line high, also before it's known.
          <div className="mt-3 h-[1.5em] overflow-hidden text-[15px] leading-normal">
            {latest && (
              <LatestEdit name={latest.name} when={formatRelativeTime(latest.updated_at)!} />
            )}
          </div>
        )}
      </div>
    </header>
  )
}

/** Holds the place of the main button until it's known where that leads. */
function ButtonPlace({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="skeleton-shimmer rounded bg-current/15">
      <span className={`invisible ${buttonClasses('primary', 'md')} ${BIG}`}>{children}</span>
    </span>
  )
}

/** The entity edited last, in one line. A long name is cut here, because CSS
 * leaves a gap between its "…" and what follows. */
function LatestEdit({ name, when }: { name: string; when: string }) {
  const line = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    const [start, rest] = line.current!.children as HTMLCollectionOf<HTMLElement>
    const letters = [...name]
    /** Shows so many letters, and says whether the rest is still in their line. */
    const show = (n: number) => {
      start.textContent =
        n < letters.length ? `${letters.slice(0, n).join('').trimEnd()}…` : name
      return rest.offsetTop <= start.offsetTop
    }
    const fit = () => {
      let [fits, tooMany] = [0, letters.length]
      if (show(tooMany)) return
      while (tooMany - fits > 1) {
        const n = (fits + tooMany) >> 1
        if (show(n)) fits = n
        else tooMany = n
      }
      show(fits)
    }
    fit()
    const fonts = document.fonts as FontFaceSet | undefined
    fonts?.addEventListener('loadingdone', fit)
    window.addEventListener('resize', fit)
    return () => {
      fonts?.removeEventListener('loadingdone', fit)
      window.removeEventListener('resize', fit)
    }
  }, [name, when])

  return (
    <p ref={line} className="break-all">
      <span>{name}</span>
      <span className="whitespace-nowrap">, edited {when}</span>
    </p>
  )
}

function Recent({
  world,
  entity,
  type,
  first,
}: {
  world: WorldOut
  entity: EntityOut
  type: EntityTypeListItem | undefined
  first: boolean
}) {
  return (
    <li className={first ? FIRST : ''}>
      <Link
        to={`/worlds/${world.id}/entities/${entity.id}`}
        className="group block rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <EntityPicture
          worldId={world.id}
          entity={entity}
          type={type}
          mood={world.mood}
          className={`block w-full rounded motion-safe:transition-transform motion-safe:duration-250 motion-safe:group-hover:-translate-y-1 ${first ? FIRST_SHAPE : SHAPE}`}
        />
        <span className="mt-3 line-clamp-3 text-[17px] leading-tight font-semibold text-ink wrap-anywhere">
          {entity.name}
        </span>{' '}
        <span className="block min-h-[1.5em] truncate text-[15px] text-ink-muted">
          {type?.name}
        </span>
      </Link>
    </li>
  )
}

/** How many entities of each type there are, most first. */
function Holds({ world, types }: { world: WorldOut; types: EntityTypeListItem[] }) {
  const colors = palette(world.mood, useIsNight())
  const held = types
    .filter((t) => t.entity_count > 0)
    .sort((a, b) => b.entity_count - a.entity_count)

  return (
    <ul className="-mx-2.5 grid grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-x-2 gap-y-1.5">
      {held.map((type) => {
        const yarn = `rgb(${typeColor(type.color, colors).join(' ')})`
        return (
          <li key={type.id}>
            <Link
              to={`/worlds/${world.id}/entities?type=${encodeURIComponent(type.key)}`}
              className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2 rounded p-2.5 font-medium text-ink hover:bg-ink/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
            >
              <span className="wrap-anywhere">{type.name}</span>{' '}
              <span className="text-ink-muted tabular-nums">{type.entity_count}</span>
              <span
                aria-hidden="true"
                className="col-span-2 h-3 rounded-[2px]"
                style={{
                  width: `${(type.entity_count / held[0].entity_count) * 100}%`,
                  backgroundImage: `repeating-linear-gradient(100deg, ${yarn} 0 5px, color-mix(in oklab, ${yarn} 72%, var(--color-ground)) 5px 7px)`,
                }}
              />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
