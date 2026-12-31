import { useLayoutEffect, useRef } from 'react'
import type { Mood } from '../moods/moods'
import { useIsNight } from '../moods/useIsNight'
import { weaveEmblem } from './emblem'
import { palette } from './palettes'
import { stitch } from './stitch'
import { wholePixels } from './weave'

interface Props {
  mood: Mood
  id: string
  typeKey: string
  typeId: string
  color: string
  /** Has to give it a size. */
  className?: string
}

/** The woven picture of an entity without a portrait. */
export default function Emblem({
  mood,
  id,
  typeKey,
  typeId,
  color,
  className,
}: Props) {
  const night = useIsNight()
  const canvas = useRef<HTMLCanvasElement>(null)

  useLayoutEffect(() => {
    const element = canvas.current!
    const ctx = element.getContext('2d')
    if (!ctx) return
    // It calls once by itself before the browser paints, then for a new size.
    // So a list of fifty is drawn after one layout, not after fifty.
    const observer = new ResizeObserver(([{ contentRect }]) => {
      const { width, height } = contentRect
      if (!width || !height) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const size = width > 90 ? 4 : width > 50 ? 3 : 2
      const { ground, warp } = palette(mood, night)
      const picture = weaveEmblem({
        width,
        height,
        cw: wholePixels(size, dpr),
        ch: wholePixels(size / 2, dpr),
        mood,
        night,
        id,
        typeKey,
        typeId,
        color,
      })
      element.width = Math.round(width * dpr)
      element.height = Math.round(height * dpr)
      stitch(ctx, picture, { dpr, ground, warp })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [mood, night, id, typeKey, typeId, color])

  // A canvas that takes its size from its own pixels would grow with every
  // drawing on a sharp screen; contained, it only has the size it's given.
  return (
    <canvas
      ref={canvas}
      aria-hidden="true"
      className={className}
      style={{ contain: 'size' }}
    />
  )
}
