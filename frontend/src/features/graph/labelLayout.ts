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

/** Estimated on-screen box for `node`'s label: centered horizontally under
 * the node, `LABEL_LINE_HEIGHT_PX` tall, `node.labelWidth` wide — both
 * divided by `k` to convert the fixed screen-pixel estimate into the
 * simulation's world-space units (the canvas renders inside a `scale(k)`
 * group, so a world-space box shrinks on screen as `k` grows). */
function labelBox(node: LabelLayoutNode, k: number): Box {
  const width = node.labelWidth / k
  const height = LABEL_LINE_HEIGHT_PX / k
  return {
    left: node.x - width / 2,
    right: node.x + width / 2,
    top: node.y,
    bottom: node.y + height,
  }
}

/** Pure, deterministic label-collision pass: sorts nodes by degree
 * (highest first, ties broken by ascending id), then greedily accepts each
 * node's label box as visible unless it intersects an already-accepted box.
 * Returns the set of node ids whose labels should be shown.
 *
 * `forcedIds` (e.g. the root, current selection, and hover target) are
 * reserved FIRST, unconditionally — every id in `forcedIds` is always
 * visible, and its box is staked out before the greedy pass over the rest,
 * so a lower-priority node's label can't get accepted into the exact space
 * a forced label renders in. Omit it (or pass an empty set) for plain
 * degree-only collision layout — behavior is unchanged from the 2-arg form. */
export function computeVisibleLabels(
  nodes: LabelLayoutNode[],
  k: number,
  forcedIds?: Set<string>,
): Set<string> {
  const forced = forcedIds ?? new Set<string>()
  const isForced = (n: LabelLayoutNode) => forced.has(n.id)
  const byDegreeThenId = (a: LabelLayoutNode, b: LabelLayoutNode) => b.degree - a.degree || a.id.localeCompare(b.id)

  const acceptedBoxes: Box[] = []
  const visible = new Set<string>()

  // Reservations first: always accepted, regardless of collision with each
  // other or anything already reserved — order amongst themselves doesn't
  // affect the outcome (all are visible either way), but a stable order
  // keeps this pass deterministic to read/debug.
  for (const node of [...nodes].filter(isForced).sort(byDegreeThenId)) {
    acceptedBoxes.push(labelBox(node, k))
    visible.add(node.id)
  }

  // Then the greedy degree-ordered pass over everyone else, same as before,
  // now competing for space against the reservations too.
  for (const node of [...nodes].filter((n) => !isForced(n)).sort(byDegreeThenId)) {
    const box = labelBox(node, k)
    if (acceptedBoxes.some((accepted) => overlaps(box, accepted))) continue
    acceptedBoxes.push(box)
    visible.add(node.id)
  }

  return visible
}
