/** Anything that owns the keyboard. Base UI portals its listboxes and dialogs
 * onto document.body as divs with ARIA roles — none of them are native form
 * controls, so a tag-name selector misses every one and a single letter both
 * kills the component's own typeahead and switches tools behind the overlay. */
export const KEYBOARD_OWNERS = [
  'input',
  'textarea',
  'select',
  '[contenteditable]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="option"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="menuitem"]',
].join(', ')
