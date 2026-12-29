/** Streamed, authenticated world-cover URLs (same-origin cookie ride-along,
 * twin of ../maps/urls.ts). A cover has no display rendition — the hero
 * serves the pristine original at /cover, cards use the capped /cover/thumb.
 * The stored object key carries a {rev} segment, so a replaced cover gets a
 * fresh key-derived ETag and the browser revalidates a stable URL. */
export const worldCoverUrl = (worldId: string) => `/api/worlds/${worldId}/cover`

/** Everything in the world as one zip file. */
export const worldExportUrl = (worldId: string) => `/api/worlds/${worldId}/export`

export const worldCoverThumbUrl = (worldId: string) => `/api/worlds/${worldId}/cover/thumb`
