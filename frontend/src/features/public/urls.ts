/** Public media URLs — unauthenticated, streamed by world slug + media id
 * (no session cookie needed; the world must be published and the entity
 * visible). Twin of ../media/urls.ts's private mediaFileUrl/mediaThumbUrl. */
export const publicMediaFileUrl = (worldSlug: string, mediaId: string) =>
  `/api/public/${worldSlug}/media/${mediaId}/file`

export const publicMediaThumbUrl = (worldSlug: string, mediaId: string) =>
  `/api/public/${worldSlug}/media/${mediaId}/thumb`

export const publicMapRenderUrl = (worldSlug: string, mapId: string) =>
  `/api/public/${worldSlug}/maps/${mapId}/render`

export const publicMapThumbUrl = (worldSlug: string, mapId: string) =>
  `/api/public/${worldSlug}/maps/${mapId}/thumb`

/** A published world's cover — public, streamed by slug. Twin of the authed
 * ../worlds/urls.ts helpers; the header hero serves the original at /cover. */
export const publicWorldCoverUrl = (worldSlug: string) => `/api/public/${worldSlug}/cover`

export const publicWorldCoverThumbUrl = (worldSlug: string) =>
  `/api/public/${worldSlug}/cover/thumb`
