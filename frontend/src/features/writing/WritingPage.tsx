import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react'
import { flushSync } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router'
// The summary is in italics. Only this page loads them.
import '@fontsource-variable/source-serif-4/wght-italic.css'
import { searchWorld } from '../../api/generated/sdk.gen'
import { getWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import type { WorldOut } from '../../api/generated/types.gen'
import { Callout, PageError, Skeleton, useToast } from '../../components/ui'
import { useStartAtTop } from '../../components/useStartAtTop'
import { useActiveCalendar } from '../calendars/useCalendars'
import Cloth from '../cloth/Cloth'
import { palette } from '../cloth/palettes'
import { useClothWorld } from '../cloth/useClothWorld'
import type { ClothWorld } from '../cloth/weave'
import StoryEditor from '../editor/StoryEditor'
import { savedAt } from '../entities/versions'
import { useIsNight } from '../moods/useIsNight'
import { worldCoverThumbUrl } from '../worlds/urls'
import DetailsPanel from './DetailsPanel'
import { addTags } from './draft'
import LeaveWarning from './LeaveWarning'
import Lines from './Lines'
import { useEntityDraft } from './useEntityDraft'
import { useTyping } from './useTyping'
import WritingBar from './WritingBar'

// The bar and a line below it on top, and a toast at the bottom.
const MARGINS = { top: 120, bottom: 96 }

const STRIPES = 'var(--color-hairline) 0 4px, var(--warp) 4px 6px'

// Where the panel comes from below and lies over the sheet: `max-[701px]`.
const PANEL_COVERS_SHEET = '(width < 701px)'

/** A sheet to write on, lying on the cloth of the world. The page of a new
 * entity stays when that's saved, and becomes the page of the entity. */
export default function WritingPage() {
  useStartAtTop()
  const { worldId, entityId } = useParams() as { worldId: string; entityId?: string }
  const navigate = useNavigate()
  const world = useQuery(getWorldOptions({ path: { world_id: worldId } })).data
  const { typing, onType, rest } = useTyping()
  const work = useEntityDraft(worldId, entityId)
  const { cloth, weave } = usePageCloth(worldId, entityId, work.status === 'ready')

  return (
    <div
      data-typing={typing || undefined}
      className="group/page flow-root max-[1180px]:pb-[30vh]"
    >
      {/* This and the bar stay in the window while the sheet scrolls. Without a
          height of their own they take no room from it. */}
      <div className="sticky top-0 h-0">
        <div className="relative h-dvh">
          {world && cloth && (
            <Cloth
              mood={world.mood}
              world={cloth.world}
              focus={cloth.focus}
              cover={world.cover_status === 'ready' ? worldCoverThumbUrl(worldId) : undefined}
              saves={cloth.saves}
              still={typing}
              onOpen={(id) => {
                if (id !== cloth.focus) navigate(`/worlds/${worldId}/entities/${id}`)
              }}
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-ground opacity-22 motion-safe:transition-opacity motion-safe:duration-1200 motion-safe:group-data-typing/page:opacity-55" />
        </div>
      </div>
      <Writing
        key={work.id}
        worldId={worldId}
        entityId={entityId}
        world={world}
        work={work}
        weave={weave}
        typing={typing}
        onType={onType}
        rest={rest}
      />
    </div>
  )
}

/** The bar, the panel and the sheet, for one draft. All that belongs to it is
 * in here, so that the next one starts with nothing of it. */
function Writing({
  worldId,
  entityId,
  world,
  work,
  weave,
  typing,
  onType,
  rest,
}: {
  worldId: string
  entityId: string | undefined
  world: WorldOut | undefined
  work: ReturnType<typeof useEntityDraft>
  weave: ReturnType<typeof usePageCloth>['weave']
} & ReturnType<typeof useTyping>) {
  const entities = `/worlds/${worldId}/entities`
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const night = useIsNight()
  const { calendar } = useActiveCalendar(worldId)
  const { status, draft, change, dirty, saving, saved, version, types, definitions, problem, error, save } =
    work
  const ready = status === 'ready'

  // A tag that is typed but not added yet is unsaved text like any other.
  const [tagText, setTagText] = useState('')
  const unsaved = dirty || tagText.trim() !== ''

  // What goes on outside of here ends with it, in the same moment: the typing,
  // and saves that someone didn't wait for.
  const isHere = useRef(true)
  useLayoutEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
      rest()
    }
  }, [rest])
  const lastSave = useRef(0)

  async function onSave() {
    rest()
    if (saving) return
    const isNew = !saved
    if (tagText) {
      change({ tags: addTags(draft.tags, tagText) })
      setTagText('')
    }
    const entity = await save()
    if (!entity) return
    toast.success(isNew ? 'Entity created' : 'Entity saved')
    const mine = ++lastSave.current
    await weave(entity.id, () => isHere.current && mine === lastSave.current)
  }

  const [leaving, setLeaving] = useState(false)
  const isMade = ready && !saving && !leaving && entityId === undefined && saved !== undefined
  useEffect(() => {
    if (isMade)
      navigate(`${entities}/${saved!.id}/edit`, { replace: true, state: { saved: true } })
  }, [isMade, navigate, entities, saved])
  const isRestored = ready && !saving && !leaving && !version && params.has('version')
  useEffect(() => {
    if (!isRestored) return
    setParams(
      (now) => {
        now.delete('version')
        return now
      },
      { replace: true },
    )
  }, [isRestored, setParams])

  // The text below would jump while someone writes, so it goes when they stop.
  const [notice, setNotice] = useState(version)
  if (notice !== version && (version || !typing)) setNotice(version)

  const sheet = useRef<HTMLDivElement>(null)
  const name = useRef<HTMLTextAreaElement>(null)
  const summary = useRef<HTMLTextAreaElement>(null)
  const story = useRef<{ focus: () => void }>(null)

  const uid = useId()
  const [panelOpen, setPanelOpen] = useState(false)
  const details = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLButtonElement>(null)

  function openPanel(by: HTMLButtonElement | null) {
    opener.current = by
    setPanelOpen(true)
  }
  function openAtType(event: MouseEvent<HTMLButtonElement>) {
    const button = event.currentTarget
    flushSync(() => openPanel(button))
    document.getElementById(`${uid}-type`)?.focus()
  }
  function closePanel() {
    // Someone who is writing goes on writing.
    if (!sheet.current?.contains(document.activeElement)) opener.current?.focus()
    setPanelOpen(false)
  }
  // Nobody should write, or be sent, where the panel hides it.
  function onSheetFocus() {
    if (window.matchMedia(PANEL_COVERS_SHEET).matches) setPanelOpen(false)
  }

  useEffect(() => {
    if (problem?.where === 'name') name.current?.focus()
    else if (problem) openPanel(details.current) // which goes to the field
  }, [problem])

  const saveKey = useEffectEvent((event: KeyboardEvent) => {
    if (!isSaveKey(event)) return
    event.preventDefault()
    if (!event.repeat) void onSave()
  })
  const escapeKey = useEffectEvent((event: KeyboardEvent) => {
    // Whatever is open on top of the panel takes it first.
    if (event.key === 'Escape' && !event.defaultPrevented && panelOpen) closePanel()
  })
  useEffect(() => {
    const onSaveKey = (event: KeyboardEvent) => saveKey(event)
    const onEscape = (event: KeyboardEvent) => escapeKey(event)
    window.addEventListener('keydown', onSaveKey, true)
    window.addEventListener('keydown', onEscape)
    return () => {
      window.removeEventListener('keydown', onSaveKey, true)
      window.removeEventListener('keydown', onEscape)
    }
  }, [])

  const { warp } = palette(world?.mood ?? 'ember', night)
  const nameError = problem?.where === 'name' ? problem.message : undefined

  return (
    <>
      <div className="pointer-events-none sticky top-0 z-20 h-0">
        <div className="flex h-dvh flex-col">
          <WritingBar
            worldId={worldId}
            worldName={world?.name}
            fades={typing && !panelOpen && !error}
            writing={
              ready
                ? {
                    entityId: saved?.id,
                    story: draft.body,
                    unsaved: unsaved || !saved || version !== undefined,
                    saving,
                    onSave: () => void onSave(),
                    panelId: `${uid}-panel`,
                    panelOpen,
                    details,
                    onDetails: ({ currentTarget }) => {
                      if (panelOpen) return closePanel()
                      // Safari doesn't on a click, and the cursor would stay in the text.
                      currentTarget.focus()
                      openPanel(currentTarget)
                    },
                  }
                : undefined
            }
          />
          {ready && error && (
            <p
              role="alert"
              className="pointer-events-auto border-b border-danger bg-ground px-[max(16px,2.2vw)] py-2 text-sm text-danger"
            >
              {error}
            </p>
          )}
          {panelOpen && (
            <DetailsPanel
              id={`${uid}-panel`}
              typeFieldId={`${uid}-type`}
              worldId={worldId}
              draft={draft}
              change={change}
              types={types}
              definitions={definitions}
              calendar={calendar}
              problem={problem}
              tagText={tagText}
              onTagText={setTagText}
              onClose={closePanel}
            />
          )}
        </div>
      </div>

      <div
        ref={sheet}
        onFocus={onSheetFocus}
        style={{ '--warp': `rgb(${warp.join(' ')})` } as CSSProperties}
        className="relative mx-auto w-[min(740px,100%)] bg-ground px-[clamp(20px,5vw,72px)] pt-[calc(60px+max(9vh-32px,16px))] pb-14 max-[940px]:mt-[200px] max-[940px]:pt-7 min-[1180px]:min-h-dvh min-[1180px]:pb-[45vh]"
      >
        <Edge className="inset-x-0 top-0 h-[7px] min-[940px]:hidden" direction="90deg" />
        <Edge className="inset-y-0 left-0 w-[7px] max-[940px]:hidden" direction="180deg" />
        <Edge className="inset-y-0 right-0 w-[7px] max-[940px]:hidden" direction="180deg" />
        {status === 'loading' && (
          <div role="status" aria-label="Loading">
            <Skeleton className="mt-8 h-14 w-3/4" />
            <Skeleton className="mt-6 h-5 w-full" />
            {['w-full', 'w-11/12', 'w-full', 'w-2/3'].map((width, i) => (
              <Skeleton key={i} className={`h-4 ${i === 0 ? 'mt-12' : 'mt-4'} ${width}`} />
            ))}
          </div>
        )}
        {status === 'failed' && (
          <PageError
            message={error!}
            action={
              entityId && params.has('version')
                ? { label: 'Back to its history', to: `${entities}/${entityId}/history` }
                : { label: 'Back to all entities', to: entities }
            }
          />
        )}
        {ready && (
          <>
            <h1 className="sr-only">{saved ? `Edit ${saved.name}` : 'New entity'}</h1>
            {notice && (
              <Callout className="mb-6 space-y-1 text-sm text-ink">
                <p>
                  This is version {notice.number}, from {savedAt(notice.created_at)}. Save to
                  restore it.
                </p>
                <p className="text-ink-muted">
                  Tags, images and relationships stay as they are now.
                  {notice.entity_type_id === null &&
                    ' So do the type and its fields, because the type it had back then was deleted.'}
                </p>
              </Callout>
            )}
            {/* What's wrong with the name stands in this row, so that nothing
                below it moves. */}
            <div className="mb-1 flex h-7 items-center gap-4 text-sm">
              <button
                type="button"
                className="-ml-1 min-w-0 cursor-pointer truncate rounded px-1 font-display font-medium text-ink-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-primary"
                onClick={openAtType}
              >
                Type: {types.find((type) => type.id === draft.typeId)?.name ?? 'none'}
              </button>
              {nameError && (
                <p id={`${uid}-name-error`} className="shrink-0 text-danger">
                  {nameError}
                </p>
              )}
            </div>
            <Lines
              ref={name}
              label="Name"
              value={draft.name}
              maxLength={200}
              autoFocus={!saved && draft.name === ''}
              errorId={nameError && `${uid}-name-error`}
              className="font-title text-[length:calc(clamp(36px,4.5vw,58px)*var(--title-scale))] leading-[1.04] text-ink"
              onChange={(name) => {
                onType()
                change({ name })
              }}
              onEnter={() => summary.current?.focus()}
            />
            <Lines
              ref={summary}
              label="Summary"
              placeholder="Summary, in a sentence"
              value={draft.summary}
              maxLength={1000}
              className="mt-3.5 font-prose text-[20px] leading-normal text-ink-muted italic"
              onChange={(summary) => {
                onType()
                change({ summary })
              }}
              onEnter={() => story.current?.focus()}
            />
            <div className="mt-[34px]">
              <StoryEditor
                ref={story}
                value={draft.body}
                margins={MARGINS}
                search={async (q) => {
                  const { data } = await searchWorld({
                    path: { world_id: worldId },
                    query: { q },
                    throwOnError: true,
                  })
                  return data.map((found) => found.name)
                }}
                onChange={(body) => {
                  onType()
                  change({ body })
                }}
              />
            </div>
          </>
        )}
      </div>
      <LeaveWarning when={unsaved} onLeaving={setLeaving} />
    </>
  )
}

/** The world as the cloth behind the page shows it: as it was when the page
 * opened, and then as it is after each save. What else is new in the world must
 * not move anything behind the text. */
function usePageCloth(worldId: string, entityId: string | undefined, ready: boolean) {
  const { world, refresh } = useClothWorld(worldId, entityId)
  const [cloth, setCloth] = useState<{
    world: ClothWorld
    focus: string | undefined
    saves: number
  }>()
  if (world && (!cloth || (!ready && cloth.focus !== entityId)))
    setCloth({ world, focus: entityId, saves: cloth?.saves ?? 0 })

  /** Weaves in what was saved, if that's still wanted when the world is there. */
  async function weave(saved: string, isWanted: () => boolean) {
    const fresh = await refresh(saved)
    if (isWanted())
      setCloth((before) => ({ world: fresh, focus: saved, saves: (before?.saves ?? 0) + 1 }))
  }
  return { cloth, weave }
}

/** The woven edge of the sheet. */
function Edge({ className, direction }: { className: string; direction: string }) {
  return (
    <div
      aria-hidden="true"
      className={`absolute ${className}`}
      style={{ background: `repeating-linear-gradient(${direction}, ${STRIPES})` }}
    />
  )
}

/** Ctrl+S or Cmd+S, also with Caps Lock, and where the keyboard has other
 * letters than ours. */
function isSaveKey(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false
  const key = event.key.toLowerCase()
  return key === 's' || (event.code === 'KeyS' && !/^[a-z]$/.test(key))
}
