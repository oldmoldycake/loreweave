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
 * Returns the set of node ids whose labels should be shown. */
export function computeVisibleLabels(nodes: LabelLayoutNode[], k: number): Set<string> {
  const ordered = [...nodes].sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id))
  const acceptedBoxes: Box[] = []
  const visible = new Set<string>()

  for (const node of ordered) {
    const box = labelBox(node, k)
    if (acceptedBoxes.some((accepted) => overlaps(box, accepted))) continue
    acceptedBoxes.push(box)
    visible.add(node.id)
  }

  return visible
}
