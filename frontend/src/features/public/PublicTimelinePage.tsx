import TimelinePage from '../timeline/TimelinePage'
import { publicEngineDefFrom } from './publicCalendar'
import { usePublicWorld } from './publicWorld'

/** TimelinePage-thin: supplies the public data source, the world's
 * already-fetched entity types/calendar, and the public entity-link
 * builder — no fork. */
export default function PublicTimelinePage() {
  const world = usePublicWorld()
  const calendar = world.calendar ? publicEngineDefFrom(world.calendar) : null
  return (
    <TimelinePage
      source={{ mode: 'public', worldSlug: world.slug }}
      entityTypes={world.types}
      calendar={calendar}
      buildEntityHref={(ref) => `/p/${world.slug}/e/${ref.slug}`}
    />
  )
}
