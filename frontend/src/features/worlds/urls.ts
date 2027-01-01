/** Streamed, authenticated world-cover URL (same-origin cookie ride-along,
 * twin of ../maps/urls.ts), capped in size. `version` is the world's
 * `cover_version`: the server ignores it, but a page that has shown an address
 * once doesn't ask for it again, so another picture needs another address. */
export const worldCoverThumbUrl = (worldId: string, version: string | null) =>
  `/api/worlds/${worldId}/cover/thumb?v=${version}`

/** Everything in the world as one zip file. */
export const worldExportUrl = (worldId: string) => `/api/worlds/${worldId}/export`
