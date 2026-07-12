/** Streamed, authenticated media URLs (same-origin: the session cookie
 * rides along on <img>/<a> requests — no fetch code needed). */
export const mediaFileUrl = (worldId: string, mediaId: string) =>
  `/api/worlds/${worldId}/media/${mediaId}/file`

export const mediaThumbUrl = (worldId: string, mediaId: string) =>
  `/api/worlds/${worldId}/media/${mediaId}/thumb`
