import type { MapTool } from './MapCanvas'

/** What to do next with the tool in hand. The gestures and keys for drawing
 * can't be seen anywhere else. */
export function DrawHint({
  tool,
  corners,
  saving,
}: {
  tool: Exclude<MapTool, 'select'>
  /** How many the shape being drawn has so far. */
  corners: number
  saving: boolean
}) {
  const placing = tool === 'pin' || tool === 'label'
  const next = saving
    ? 'Saving…'
    : placing
      ? `Click where the ${tool === 'pin' ? 'pin' : 'text'} goes.`
      : corners === 0
        ? 'Click to place corners, or hold and drag to trace.'
        : tool === 'region'
          ? 'Enter, a double-click or a click on the first corner finishes it.'
          : 'Enter or a double-click finishes it.'
  return (
    <div
      role="status"
      // Below the search box while there's no room next to it.
      className="mt-12 w-max max-w-md rounded border border-hairline bg-surface px-3 py-1.5 text-center text-xs text-ink shadow-md xl:mt-0"
    >
      <p>{next}</p>
      {!saving && (
        <p className="text-ink-muted">
          {corners > 0 && 'Backspace: one corner back. '}
          Esc: cancel. Hold Space: move the map.
        </p>
      )}
    </div>
  )
}
