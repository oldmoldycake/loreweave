import { useEffect, useLayoutEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useMatch } from 'react-router'
import { getWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import { loadTitleFont } from './moods'

/** Puts the mood of the world in the address on <html>, where index.css swaps
 * the colors for it, dialogs and menus included. Renders nothing. */
export default function WorldMood() {
  const worldId = useMatch('/worlds/:worldId/*')?.params.worldId
  const world = useQuery({
    ...getWorldOptions({ path: { world_id: worldId! } }),
    enabled: !!worldId,
  })
  const mood = world.data?.mood

  // Before the browser paints, so a page never shows in the wrong colors.
  useLayoutEffect(() => {
    if (!mood) return
    document.documentElement.dataset.mood = mood
    return () => {
      delete document.documentElement.dataset.mood
    }
  }, [mood])

  useEffect(() => {
    // Without the file, titles show in the fallback face.
    if (mood) loadTitleFont(mood).catch(() => {})
  }, [mood])

  return null
}
