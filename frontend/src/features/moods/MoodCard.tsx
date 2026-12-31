import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { IconCheck } from '@tabler/icons-react'
import {
  getWorldQueryKey,
  listWorldsQueryKey,
  updateWorldMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { WorldOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Card, ErrorText, SectionRule } from '../../components/ui'
import { palette } from '../cloth/palettes'
import { stitch } from '../cloth/stitch'
import { useClothWorld } from '../cloth/useClothWorld'
import { weave, wholePixels, type ClothWorld } from '../cloth/weave'
import { loadTitleFont, MOODS, type Mood } from './moods'
import { useIsNight } from './useIsNight'

// More would be a blur in a picture this small.
const THREADS = 10
// A swatch is woven this much larger than it shows, stitches included, so that
// the little picture holds the whole scene.
const SCALE = 4

/** Picks the world's mood, for owners and editors. */
export default function MoodCard({ world }: { world: WorldOut }) {
  const queryClient = useQueryClient()
  const { world: woven } = useClothWorld(world.id)
  const few = useMemo(() => woven && firstThreads(woven), [woven])

  useEffect(() => {
    // Without the file, a name shows in the fallback face.
    for (const { key } of MOODS) loadTitleFont(key).catch(() => {})
  }, [])

  const update = useMutation({
    ...updateWorldMutation(),
    // One at a time: the pick made last is also the one stored last.
    scope: { id: `mood-${world.id}` },
    onSuccess: (data) => {
      queryClient.setQueryData(getWorldQueryKey({ path: { world_id: world.id } }), data)
      void queryClient.invalidateQueries({ queryKey: listWorldsQueryKey() })
    },
  })

  return (
    <section className="space-y-3" aria-label="mood">
      <SectionRule>Mood</SectionRule>
      <Card className="space-y-4">
        <p className="text-sm text-ink-muted">
          The mood belongs to the world. Light or dark is each person's own choice.
        </p>
        <div role="group" aria-label="Mood" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {MOODS.map(({ key, name }) => {
            const pressed = world.mood === key
            return (
              <button
                key={key}
                type="button"
                aria-pressed={pressed}
                onClick={() => {
                  // While one is under way, the stored mood may still change.
                  if (pressed && !update.isPending) return
                  update.mutate({ path: { world_id: world.id }, body: { mood: key } })
                }}
                className={`relative overflow-hidden rounded border-2 bg-ground text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${pressed ? 'border-primary' : 'border-hairline hover:border-primary/50'}`}
              >
                <Swatch mood={key} world={few} />
                {pressed && (
                  <span className="absolute top-1.5 right-1.5 rounded-full bg-primary p-1 text-on-accent">
                    <IconCheck size={14} stroke={3} aria-hidden />
                  </span>
                )}
                <span
                  data-lettering={key}
                  className="flex min-h-11 items-center px-2.5 font-title text-[length:calc(max(0.75,var(--title-scale))*18px)] leading-tight text-ink"
                >
                  {name}
                </span>
              </button>
            )
          })}
        </div>
        <ErrorText>
          {update.isError ? errorDetail(update.error, 'Could not change the mood') : null}
        </ErrorText>
      </Card>
    </section>
  )
}

/** The part of the world a swatch shows. Undefined where the entities couldn't
 * be loaded: a sky without threads would say there are none. */
function firstThreads({ threads, links, count }: ClothWorld) {
  if (count > 0 && threads.length === 0) return undefined
  return {
    threads: threads.slice(0, THREADS),
    links: links.filter(([a, b]) => a < THREADS && b < THREADS),
    count,
  }
}

/** The world's cloth in one mood, drawn small. Plain ground until it can be. */
function Swatch({ mood, world }: { mood: Mood; world: ClothWorld | undefined }) {
  const night = useIsNight()
  const canvas = useRef<HTMLCanvasElement>(null)

  useLayoutEffect(() => {
    const element = canvas.current!
    const ctx = element.getContext('2d')
    if (!ctx || !world) return
    const observer = new ResizeObserver(([{ contentRect }]) => {
      const { width, height } = contentRect
      if (!width || !height) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const cw = wholePixels(3, dpr)
      const ch = wholePixels(1.5, dpr)
      const picture = weave({
        width: width * SCALE,
        height: height * SCALE,
        cw: cw * SCALE,
        ch: ch * SCALE,
        mood,
        night,
        world,
        // All of it is woven, however young the world.
        bottom: height * SCALE,
      })
      element.width = Math.round(width * dpr)
      element.height = Math.round(height * dpr)
      const { ground, warp } = palette(mood, night)
      stitch(ctx, { ...picture, cw, ch }, { dpr, ground, warp })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [mood, night, world])

  return <canvas ref={canvas} aria-hidden="true" className="block h-21 w-full" />
}
