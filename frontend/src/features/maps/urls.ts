/** Streamed, authenticated map-image URLs (same-origin cookie ride-along,
 * twin of ../media/urls.ts). /render serves the capped display rendition
 * (or the original when it was already small); /file is the pristine original. */
export const mapRenderUrl = (worldId: string, mapId: string) =>
  `/api/worlds/${worldId}/maps/${mapId}/render`

export const mapThumbUrl = (worldId: string, mapId: string) =>
  `/api/worlds/${worldId}/maps/${mapId}/thumb`

export const mapFileUrl = (worldId: string, mapId: string) =>
  `/api/worlds/${worldId}/maps/${mapId}/file`
