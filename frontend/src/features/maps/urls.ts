/** Streamed, authenticated map-image URLs (same-origin cookie ride-along,
 * twin of ../media/urls.ts). /render serves the capped display rendition
 * (or the original when it was already small); /file is the pristine original.
 * `version` is the map's `image_version`, which makes for another address once
 * there's another picture (see ../worlds/urls.ts). */
export const mapRenderUrl = (worldId: string, mapId: string, version: string | null) =>
  `/api/worlds/${worldId}/maps/${mapId}/render?v=${version}`

export const mapThumbUrl = (worldId: string, mapId: string, version: string | null) =>
  `/api/worlds/${worldId}/maps/${mapId}/thumb?v=${version}`

export const mapFileUrl = (worldId: string, mapId: string, version: string | null) =>
  `/api/worlds/${worldId}/maps/${mapId}/file?v=${version}`
