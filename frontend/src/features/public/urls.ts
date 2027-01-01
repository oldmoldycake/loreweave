/** Public media URLs — unauthenticated, streamed by world slug + media id
 * (no session cookie needed; the world must be published and the entity
 * visible). Twin of ../media/urls.ts's private mediaFileUrl/mediaThumbUrl. */
export const publicMediaFileUrl = (worldSlug: string, mediaId: string) =>
  `/api/public/${worldSlug}/media/${mediaId}/file`

export const publicMediaThumbUrl = (worldSlug: string, mediaId: string) =>
  `/api/public/${worldSlug}/media/${mediaId}/thumb`

/** Map images, twins of ../maps/urls.ts: `version` is the map's `image_version`. */
export const publicMapRenderUrl = (worldSlug: string, mapId: string, version: string | null) =>
  `/api/public/${worldSlug}/maps/${mapId}/render?v=${version}`

export const publicMapThumbUrl = (worldSlug: string, mapId: string, version: string | null) =>
  `/api/public/${worldSlug}/maps/${mapId}/thumb?v=${version}`

/** A published world's cover — public, streamed by slug. Twin of the authed
 * ../worlds/urls.ts helpers, `version` included; the hero of the first page
 * serves the original at /cover. */
export const publicWorldCoverUrl = (worldSlug: string, version: string | null) =>
  `/api/public/${worldSlug}/cover?v=${version}`
