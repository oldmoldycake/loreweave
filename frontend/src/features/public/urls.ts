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
