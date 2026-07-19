import GraphPage from '../graph/GraphPage'
import type { RenderNode } from '../graph/graphData'
import { publicMediaFileUrl, publicMediaThumbUrl } from './urls'
import { usePublicWorld } from './publicWorld'

/** GraphPage-thin: supplies the public data source, the public "Open
 * entity" link builder, and the public media-url builder — no fork. */
export default function PublicGraphPage() {
  const world = usePublicWorld()
  return (
    <GraphPage
      source={{ mode: 'public', worldSlug: world.slug, entityTypes: world.types }}
      buildEntityHref={(node: RenderNode) => `/p/${world.slug}/e/${node.slug}`}
      buildMediaUrl={(mediaId, thumbReady) =>
        thumbReady ? publicMediaThumbUrl(world.slug, mediaId) : publicMediaFileUrl(world.slug, mediaId)
      }
      entitiesHref={`/p/${world.slug}`}
    />
  )
}
