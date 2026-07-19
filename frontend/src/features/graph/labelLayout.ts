/** Node shape the label-collision algorithm needs — a subset of `SimNode`
 * plus a caller-estimated pixel width for the rendered label text. Kept
 * decoupled from `SimNode` so this module stays pure and framework-free. */
export type LabelLayoutNode = {
  id: string
  x: number
  y: number
  degree: number
  labelWidth: number
}

/** A label's rendered text is one line at a fixed CSS pixel height,
 * regardless of zoom — see the 1/k scaling below. */
const LABEL_LINE_HEIGHT_PX = 16

type Box = { left: number; right: number; top: number; bottom: number }

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

/** Which side of the node a label was placed on. Forced labels are always
 * `'below'` (position fixed — see `computeVisibleLabels`); non-forced
 * candidates try `'below'` first and fall back to `'above'` only if the
 * below box collides with something already accepted. */
export type LabelPlacement = 'below' | 'above'

/** Estimated on-screen box for `node`'s label: centered horizontally on the
 * node, `LABEL_LINE_HEIGHT_PX` tall, `node.labelWidth` wide — both divided
 * by `k` to convert the fixed screen-pixel estimate into the simulation's
 * world-space units (the canvas renders inside a `scale(k)` group, so a
 * world-space box shrinks on screen as `k` grows).
 *
 * `placement` picks which side of the node the box sits on: `'below'` runs
 * from `node.y` downward (as before); `'above'` is its mirror image across
 * `node.y` — same width/height, running upward instead. */
function labelBox(node: LabelLayoutNode, k: number, placement: LabelPlacement): Box {
  const width = node.labelWidth / k
  const height = LABEL_LINE_HEIGHT_PX / k
  const left = node.x - width / 2
  const right = node.x + width / 2
  return placement === 'below'
    ? { left, right, top: node.y, bottom: node.y + height }
    : { left, right, top: node.y - height, bottom: node.y }
}

/** Pure, deterministic label-collision pass: sorts nodes by degree
 * (highest first, ties broken by ascending id), then greedily accepts each
 * node's label box as visible unless it intersects an already-accepted box.
 * Returns a map from visible node id to which side of the node its label was
 * placed on ('below' or 'above') — an id absent from the map has no visible
 * label.
 *
 * Each non-forced candidate gets two tries, in order: first the below-node
 * box (as before); if that collides, the above-node box (its mirror image —
 * same width/height, offset upward instead of down). It's accepted at
 * whichever placement fits first, and hidden entirely only if BOTH collide.
 *
 * This is NOT a strict superset of the old below-only pass's visible set in
 * every case, despite each individual candidate getting a strictly easier
 * time (a second chance instead of an immediate hide): a higher-priority
 * candidate that now claims an 'above' box occupies space the old algorithm
 * never used, and a lower-priority candidate further down the degree order
 * can collide with THAT box where it previously had a clear below-slot — so
 * in a 3+-node cluster, offset alternation can occasionally hide a node that
 * used to be visible, even though no single candidate's own two-try check
 * got any stricter. It remains true one-on-one: for exactly two candidates
 * whose boxes only ever interact with each other, both fit (see
 * labelLayout.test.ts).
 *
 * `forcedIds` (e.g. the root, current selection, and hover target) are
 * reserved FIRST, unconditionally, and always at the below placement —
 * simplest, and it preserves the existing fixed-position semantics for
 * these high-priority labels. Every id in `forcedIds` is always visible,
 * and its box is staked out before the pass over the rest, so a
 * lower-priority node's label can't get accepted into the exact space a
 * forced label renders in. Omit it (or pass an empty set) for plain
 * degree-only collision layout — behavior is unchanged from the 2-arg form. */
export function computeVisibleLabels(
  nodes: LabelLayoutNode[],
  k: number,
  forcedIds?: Set<string>,
): Map<string, LabelPlacement> {
  const forced = forcedIds ?? new Set<string>()
  const isForced = (n: LabelLayoutNode) => forced.has(n.id)
  const byDegreeThenId = (a: LabelLayoutNode, b: LabelLayoutNode) => b.degree - a.degree || a.id.localeCompare(b.id)

  const acceptedBoxes: Box[] = []
  const placements = new Map<string, LabelPlacement>()

  // Tries `placement` for `node`: accepts (records the box, records the
  // placement, returns true) unless it collides with something already
  // accepted, in which case it's left untouched and this returns false.
  const tryPlace = (node: LabelLayoutNode, placement: LabelPlacement): boolean => {
    const box = labelBox(node, k, placement)
    if (acceptedBoxes.some((accepted) => overlaps(box, accepted))) return false
    acceptedBoxes.push(box)
    placements.set(node.id, placement)
    return true
  }

  // Reservations first: always accepted, regardless of collision with each
  // other or anything already reserved — order amongst themselves doesn't
  // affect the outcome (all are visible either way), but a stable order
  // keeps this pass deterministic to read/debug. Always below: fixed
  // position, unconditional — pushed directly rather than through
  // `tryPlace`, which only accepts when there's no collision.
  for (const node of [...nodes].filter(isForced).sort(byDegreeThenId)) {
    acceptedBoxes.push(labelBox(node, k, 'below'))
    placements.set(node.id, 'below')
  }

  // Then the greedy degree-ordered pass over everyone else, now competing
  // for space against the reservations too, and trying below then above
  // before giving up (hidden — density threshold: no third slot).
  for (const node of [...nodes].filter((n) => !isForced(n)).sort(byDegreeThenId)) {
    if (!tryPlace(node, 'below')) tryPlace(node, 'above')
  }

  return placements
}
