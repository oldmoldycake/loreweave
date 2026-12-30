import { useState } from 'react'
import type { EntityOut, EntityTypeOut } from '../../api/generated/types.gen'
import { mediaThumbUrl } from '../media/urls'
import type { Mood } from '../moods/moods'
import Emblem from './Emblem'
import { UNKNOWN_COLOR } from './palettes'

interface Props {
  worldId: string
  entity: Pick<EntityOut, 'id' | 'entity_type_id' | 'portrait_media_id'>
  type: EntityTypeOut | undefined
  mood: Mood
  /** Has to give it a size. */
  className?: string
}

/** An entity's portrait, or a woven emblem without one. The entity's name
 * always stands beside it, so it has no words of its own. */
export default function EntityPicture({
  worldId,
  entity,
  type,
  mood,
  className = '',
}: Props) {
  const portrait = entity.portrait_media_id
  const [failed, setFailed] = useState<string>()

  if (portrait && portrait !== failed)
    return (
      <img
        src={mediaThumbUrl(worldId, portrait)}
        alt=""
        onError={() => setFailed(portrait)}
        className={`object-cover ${className}`}
      />
    )
  return (
    <Emblem
      mood={mood}
      id={entity.id}
      typeKey={type?.key ?? ''}
      typeId={entity.entity_type_id}
      color={type?.color ?? UNKNOWN_COLOR}
      className={className}
    />
  )
}
