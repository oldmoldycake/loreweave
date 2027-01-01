import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import { getWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import { useStartAtTop } from '../../components/useStartAtTop'
import Cloth from '../cloth/Cloth'
import { useClothWorld } from '../cloth/useClothWorld'
import type { ClothWorld } from '../cloth/weave'
import { worldCoverThumbUrl } from '../worlds/urls'
import { useEntityDraft } from './useEntityDraft'
import { useTyping } from './useTyping'
import Writing from './Writing'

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
              cover={
                world.cover_status === 'ready'
                  ? worldCoverThumbUrl(worldId, world.cover_version)
                  : undefined
              }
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
