/** Whether a mouse press opens the browser's menu: the right button, or a
 * click with Ctrl on a Mac. The menu can swallow the release, and whatever
 * the press had picked up would follow the mouse from then on. Touch events
 * have no `button`. */
export function opensMenu(e: { button?: number; ctrlKey: boolean }): boolean {
  return e.button === 2 || (e.button !== undefined && e.ctrlKey)
}
