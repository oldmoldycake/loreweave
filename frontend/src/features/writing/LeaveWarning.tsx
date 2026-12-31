import { useEffect } from 'react'
import { useBlocker } from 'react-router'
import { ConfirmDialog } from '../../components/ui'
import { isMoveAfterSave } from './moveAfterSave'

/** Asks before unsaved text is left behind: by a link, by going back or
 * forward, or by closing the tab. */
export default function LeaveWarning({
  when,
  onLeaving,
}: {
  when: boolean
  /** Whether someone is on the way out. The page mustn't go elsewhere then. */
  onLeaving?: (leaving: boolean) => void
}) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation, historyAction }) =>
      when &&
      nextLocation.pathname !== currentLocation.pathname &&
      !isMoveAfterSave(historyAction, nextLocation),
  )

  useEffect(() => {
    if (!when) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [when])

  const leaving = blocker.state !== 'unblocked'
  useEffect(() => onLeaving?.(leaving), [onLeaving, leaving])

  // The save that was running when the question came up is through.
  useEffect(() => {
    if (!when && blocker.state === 'blocked') blocker.proceed()
  }, [when, blocker])

  return (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      onOpenChange={(open) => {
        if (!open) blocker.reset?.()
      }}
      title="Leave without saving?"
      description="What you wrote since the last save will be lost."
      confirmLabel="Leave"
      onConfirm={() => blocker.proceed?.()}
      danger
    />
  )
}
