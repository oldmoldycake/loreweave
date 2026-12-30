import type { WorldOut } from '../../api/generated/types.gen'

export type Mood = WorldOut['mood']

export const MOODS: { key: Mood; name: string }[] = [
  { key: 'ember', name: 'Ember' },
  { key: 'sea', name: 'Deep sea' },
  { key: 'star', name: 'Starlight' },
  { key: 'parchment', name: 'Parchment' },
]

// One weight each, the one index.css gives as --title-weight. With import(),
// so that nobody downloads a face before seeing a world that wears it.
const TITLE_FONTS: Record<Mood, () => Promise<unknown>> = {
  ember: () => import('@fontsource/almendra/700.css'),
  sea: () => import('@fontsource/cormorant-upright/600.css'),
  star: () => import('@fontsource/michroma/400.css'),
  parchment: () => import('@fontsource/im-fell-double-pica/400.css'),
}

export function loadTitleFont(mood: Mood): Promise<unknown> {
  return TITLE_FONTS[mood]()
}
