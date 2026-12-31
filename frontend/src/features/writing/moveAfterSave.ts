import type { Location, NavigationType } from 'react-router'

/** Whether nobody went anywhere: after its first save the page of a new entity
 * moves to the entity's address, and keeps the text. The browser's history keeps
 * that state, but coming back there later is going there like any other. */
export function isMoveAfterSave(action: `${NavigationType}`, to: Location): boolean {
  return action !== 'POP' && to.state?.saved === true
}
