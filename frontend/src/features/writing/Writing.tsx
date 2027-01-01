import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type MouseEvent,
} from 'react'
import { flushSync } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router'
// The summary is in italics. Only this page loads them.
import '@fontsource-variable/source-serif-4/wght-italic.css'
import { searchWorld } from '../../api/generated/sdk.gen'
import type { WorldOut } from '../../api/generated/types.gen'
import { Callout, PageError, Skeleton, useToast } from '../../components/ui'
import { useActiveCalendar } from '../calendars/useCalendars'
import { palette } from '../cloth/palettes'
import StoryEditor from '../editor/StoryEditor'
import { savedAt } from '../entities/versions'
import { useIsNight } from '../moods/useIsNight'
import { useWorldRole } from '../worlds/useWorldRole'
import DetailsPanel from './DetailsPanel'
import { addTags } from './draft'
import LeaveWarning from './LeaveWarning'
import Lines from './Lines'
import LinkedCards from './LinkedCards'
import type { useEntityDraft } from './useEntityDraft'
import type { useTyping } from './useTyping'
import WritingBar from './WritingBar'

// The bar and a line below it on top, and a toast at the bottom.
const MARGINS = { top: 120, bottom: 96 }

const STRIPES = 'var(--color-hairline) 0 4px, var(--warp) 4px 6px'

// Where the panel comes from below and lies over the sheet: `max-[701px]`.
const PANEL_COVERS_SHEET = '(width < 701px)'

/** The bar, the panel and the sheet, for one draft. All that belongs to it is
 * in here, so that the next one starts with nothing of it. */
export default function Writing({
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
  weave: (saved: string, isWanted: () => boolean) => Promise<void>
} & ReturnType<typeof useTyping>) {
  const entities = `/worlds/${worldId}/entities`
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const night = useIsNight()
  const { calendar } = useActiveCalendar(worldId)
  const { status, draft, change, dirty, saving, saved, version, types, definitions, problem, error, save } =
    work

  // A tag that is typed but not added yet is unsaved text like any other.
  const [tagText, setTagText] = useState('')
  const unsaved = dirty || tagText.trim() !== ''

  // Better to hear it now than with the first save. But once something has been
  // written here the page stays, whatever happens to the role: the text would go
  // with it. Then only the server refuses.
  const { role, canEdit } = useWorldRole(worldId)
  const [begun, setBegun] = useState(false)
  if (unsaved && !begun) setBegun(true)
  const readOnly = role !== undefined && !canEdit && !begun
  const ready = status === 'ready' && !readOnly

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
    if (saving || readOnly) return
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
  const aboveStory = useRef<HTMLDivElement>(null)
  const [links, setLinks] = useState<{ name: string; top: number }[]>([])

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
  function uncoverSheet() {
    if (window.matchMedia(PANEL_COVERS_SHEET).matches) setPanelOpen(false)
  }
  function onCardFocus({ target }: FocusEvent) {
    // The browser may still have to scroll to the card.
    requestAnimationFrame(() => {
      const panel = document.getElementById(`${uid}-panel`)
      if (panel && shareCovered(target, panel) > 0.5) setPanelOpen(false)
    })
  }

  useEffect(() => {
    if (problem?.where === 'name') {
      name.current?.focus()
      uncoverSheet() // if it had the focus already
    } else if (problem) openPanel(details.current) // which goes to the field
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
          {ready && panelOpen && (
            <DetailsPanel
              id={`${uid}-panel`}
              typeFieldId={`${uid}-type`}
              worldId={worldId}
              world={world}
              saved={saved}
              saving={saving}
              onUpdateAddress={work.updateAddress}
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

      {/* From 1180 px on it lies left of the middle by half the width of the
          cards beside it, also without cards: it would jump with the first. */}
      <div
        ref={sheet}
        onFocus={uncoverSheet}
        style={{ '--warp': `rgb(${warp.join(' ')})` } as CSSProperties}
        className="relative mx-auto w-[min(740px,100%)] bg-ground px-(--pad) pt-[calc(60px+max(9vh-32px,16px))] pb-14 [--pad:clamp(20px,5vw,72px)] max-[940px]:mt-[200px] max-[940px]:pt-7 min-[1180px]:right-[148px] min-[1180px]:grid min-[1180px]:min-h-dvh min-[1180px]:grid-cols-1 min-[1180px]:content-start min-[1180px]:pb-[45vh]"
      >
        <Edge className="inset-x-0 top-0 h-[7px] min-[940px]:hidden" direction="90deg" />
        <Edge className="inset-y-0 left-0 w-[7px] max-[940px]:hidden" direction="180deg" />
        <Edge className="inset-y-0 right-0 w-[7px] max-[940px]:hidden" direction="180deg" />
        {readOnly && status !== 'failed' && (
          <PageError
            heading="Editors only"
            message="You can read this world, but not write in it. Its owner can make you an editor."
            action={
              entityId
                ? { label: 'Back to the entity', to: `${entities}/${entityId}` }
                : { label: 'Back to all entities', to: entities }
            }
          />
        )}
        {status === 'loading' && !readOnly && (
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
            <div className="min-w-0 [grid-area:1/1]">
              <div ref={aboveStory} className="pb-[34px]">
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
              </div>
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
                onLinks={setLinks}
              />
            </div>
            <LinkedCards
              worldId={worldId}
              entityId={saved?.id}
              mood={world?.mood ?? 'ember'}
              types={types}
              links={links}
              draft={draft}
              above={aboveStory}
              onFocus={onCardFocus}
            />
          </>
        )}
      </div>
      <LeaveWarning when={unsaved} onLeaving={setLeaving} />
    </>
  )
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

/** How much of `element` lies behind `cover`, from 0 to 1. */
function shareCovered(element: Element, cover: Element) {
  const [a, b] = [element.getBoundingClientRect(), cover.getBoundingClientRect()]
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left)
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  return (Math.max(0, width) * Math.max(0, height)) / (a.width * a.height)
}
