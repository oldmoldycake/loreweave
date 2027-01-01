/** Screen-space grid clustering — the automatic answer to "pin soup" at low
 * zoom (WA's most-upvoted complaint). Pure and transform-agnostic: callers
 * pass coordinates in SCREEN pixels, counted from a point that moves with the
 * map, so that panning changes no cluster; anything sharing a grid cell in
 * >= minCluster company collapses into one count chip at the members'
 * centroid. */

export type ClusterItem = {
  id: string
  sx: number
  sy: number
  /** Goes into no cluster, but keeps its place among the singles. */
  alone?: boolean
}

export type ClusterChip = {
  key: string
  count: number
  sx: number
  sy: number
  memberIds: string[]
}

export const CLUSTER_CELL_PX = 56
export const CLUSTER_MIN = 3

export function clusterPins<T extends ClusterItem>(
  items: T[],
  cellPx: number = CLUSTER_CELL_PX,
  minCluster: number = CLUSTER_MIN,
): { singles: T[]; clusters: ClusterChip[] } {
  const cells = new Map<string, T[]>()
  const singles = items.filter((item) => item.alone)
  for (const item of items) {
    if (item.alone) continue
    const key = `${Math.floor(item.sx / cellPx)}:${Math.floor(item.sy / cellPx)}`
    const bucket = cells.get(key)
    if (bucket) bucket.push(item)
    else cells.set(key, [item])
  }
  const clusters: ClusterChip[] = []
  for (const [key, bucket] of cells) {
    if (bucket.length < minCluster) {
      singles.push(...bucket)
      continue
    }
    clusters.push({
      key,
      count: bucket.length,
      sx: bucket.reduce((s, b) => s + b.sx, 0) / bucket.length,
      sy: bucket.reduce((s, b) => s + b.sy, 0) / bucket.length,
      memberIds: bucket.map((b) => b.id),
    })
  }
  // Stable order for rendering: singles by id, clusters by key.
  singles.sort((a, b) => a.id.localeCompare(b.id))
  clusters.sort((a, b) => a.key.localeCompare(b.key))
  return { singles, clusters }
}
