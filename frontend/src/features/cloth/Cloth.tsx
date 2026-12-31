import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { Mood } from '../moods/moods'
import { useIsNight } from '../moods/useIsNight'
import { threadAt, threadLine } from './findThread'
import { hangCloth, type Woven } from './paint'
import type { ClothWorld } from './weave'

interface Props {
  mood: Mood
  /** Painted again for every new object, so keep it while nothing changes. */
  world: ClothWorld
  focus?: string
  /** The address of the cover art's thumbnail. */
  cover?: string
  /** What the cloth has to leave readable. When it moves, the cloth follows at
   * once, on purpose also while `still`: it would be hard to read otherwise. */
  title?: RefObject<HTMLElement | null>
  /** One higher than before: `world` is woven in with the shuttle. */
  saves?: number
  /** While true, nothing on the cloth moves. Only a new size, mood or place of
   * the title, and day and night, are still painted, without a fade. */
  still?: boolean
  onPainted?: (painted: { onHill: boolean }) => void
  onOpen?: (entityId: string) => void
}

/** The image at `address`: null if it failed or there's none, undefined while
 * it loads. */
function useImage(address: string | undefined) {
  const [loaded, setLoaded] = useState<{
    address: string
    image: HTMLImageElement | null
  }>()
  useEffect(() => {
    if (!address) return
    const image = new Image()
    image.onload = () => setLoaded({ address, image })
    image.onerror = () => setLoaded({ address, image: null })
    image.src = address
    return () => {
      image.onload = image.onerror = null
    }
  }, [address])
  if (!address) return null
  return loaded?.address === address ? loaded.image : undefined
}

/**
 * A world as a woven picture. Fills its nearest positioned ancestor, behind
 * whatever comes after it there. Decoration only: without a canvas it stays
 * empty, and everything on it can be reached another way.
 */
export default function Cloth({
  mood,
  world,
  focus,
  cover: address,
  title,
  saves = 0,
  still = false,
  onPainted,
  onOpen,
}: Props) {
  const night = useIsNight()
  const cover = useImage(address)
  const box = useRef<HTMLDivElement>(null)
  const cloth = useRef<HTMLCanvasElement>(null)
  const ghost = useRef<HTMLCanvasElement>(null)
  const shuttle = useRef<SVGSVGElement>(null)
  const hanging = useRef<ReturnType<typeof hangCloth>>(null)
  const inEffect = useRef(false)
  const [woven, setWoven] = useState<Woven>()

  const tellPage = useEffectEvent((onHill: boolean) => onPainted?.({ onHill }))

  useLayoutEffect(() => {
    hanging.current = hangCloth(
      {
        box: box.current!,
        cloth: cloth.current!,
        ghost: ghost.current!,
        shuttle: shuttle.current!,
      },
      {
        // The page has to change its text color in the same frame. After a
        // layout effect React does so by itself; at other times it would wait.
        onHill: (onHill) =>
          inEffect.current
            ? tellPage(onHill)
            : flushSync(() => tellPage(onHill)),
        woven: setWoven,
      },
    )
    return () => {
      hanging.current?.takeDown()
      hanging.current = null
    }
  }, [])

  const show = () =>
    hanging.current?.show({
      mood,
      night,
      world,
      focus,
      cover,
      title: title?.current ?? null,
      saves,
      still,
    })
  // After every render, because the title may have moved with it. React fills
  // the ref of a title further down the page only after this effect, but before
  // the browser paints.
  useLayoutEffect(() => {
    if (title && !title.current) {
      let over = false
      queueMicrotask(() => {
        if (!over) show()
      })
      return () => {
        over = true
      }
    }
    inEffect.current = true
    show()
    inEffect.current = false
  })

  return (
    <div ref={box} aria-hidden="true" className="absolute inset-0">
      <div className="absolute inset-0 overflow-hidden">
        <canvas ref={cloth} className="absolute top-0 left-0 w-full" />
        <canvas ref={ghost} className="absolute top-0 left-0 w-full opacity-0" />
        <svg
          ref={shuttle}
          data-shuttle
          width="74"
          height="18"
          viewBox="0 0 74 18"
          className="absolute top-0 left-0"
          style={{
            visibility: 'hidden',
            filter: 'drop-shadow(0 3px 3px rgb(0 0 0 / 0.35))',
          }}
        >
          <path
            d="M1 9C14 0 60 0 73 9 60 18 14 18 1 9Z"
            className="fill-primary"
          />
          <rect
            x="24"
            y="6"
            width="26"
            height="6"
            rx="3"
            className="fill-on-accent"
          />
        </svg>
      </div>
      {onOpen && woven && !still && (
        <ThreadNames woven={woven} onOpen={onOpen} />
      )}
    </div>
  )
}

/** Names the thread under a mouse and opens its entity on a click. */
function ThreadNames({
  woven,
  onOpen,
}: {
  woven: Woven
  onOpen: (entityId: string) => void
}) {
  const [last, setPointed] = useState<{
    woven: Woven
    thread: number
    x: number // in the window
    y: number
  }>()
  // In a new picture something else may lie there.
  const pointed = last?.woven === woven ? last : undefined
  const thread = pointed?.thread
  // Another place on the cloth comes under the pointer.
  useEffect(() => {
    const forget = () => setPointed(undefined)
    window.addEventListener('scroll', forget, true)
    return () => window.removeEventListener('scroll', forget, true)
  }, [])
  const line = useMemo(
    () => (thread === undefined ? undefined : threadLine(woven, thread)),
    [woven, thread],
  )

  const find = (e: MouseEvent) => {
    const { left, top } = e.currentTarget.getBoundingClientRect()
    const [x, y] = [e.clientX - left, e.clientY - top]
    return { woven, thread: threadAt(woven, x, y), x: e.clientX, y: e.clientY }
  }
  const point = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    const found = find(e)
    setPointed(found.thread < 0 ? undefined : found)
  }

  return (
    <div
      data-names
      className={`absolute inset-0 ${pointed ? 'cursor-pointer' : ''}`}
      onPointerMove={point}
      onPointerLeave={() => setPointed(undefined)}
      onClick={(e) => {
        // Only a thread whose name was there to read, so never for a finger.
        const { thread: clicked } = find(e)
        if (pointed && clicked === pointed.thread)
          onOpen(woven.world.threads[clicked].id)
      }}
    >
      {line && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full">
          <path
            d={line.d}
            fill="none"
            stroke={line.color}
            strokeWidth={line.width}
          />
        </svg>
      )}
      {pointed &&
        // Not in here: what comes after the cloth on the page would cover it.
        createPortal(
          <div
            aria-hidden="true"
            className="pointer-events-none fixed z-20 max-w-64 truncate rounded bg-ground px-3 py-1.5 font-semibold text-ink shadow-lg"
            style={{
              top: pointed.y + 18,
              // To the left of the pointer where there's no room on its right.
              ...(pointed.x + 272 > window.innerWidth
                ? { right: `calc(100% - ${pointed.x - 8}px)` }
                : { left: pointed.x + 16 }),
            }}
          >
            {woven.world.threads[pointed.thread].name}
          </div>,
          document.body,
        )}
    </div>
  )
}
