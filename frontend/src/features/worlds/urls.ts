/** Streamed, authenticated world-cover URL (same-origin cookie ride-along,
 * twin of ../maps/urls.ts), capped in size. The stored object key carries a
 * {rev} segment, so a replaced cover gets a fresh key-derived ETag and the
 * browser revalidates a stable URL. */
export const worldCoverThumbUrl = (worldId: string) => `/api/worlds/${worldId}/cover/thumb`

/** Everything in the world as one zip file. */
export const worldExportUrl = (worldId: string) => `/api/worlds/${worldId}/export`
