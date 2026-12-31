import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Navigate, useLocation, useNavigationType } from 'react-router'
import { isLoggedOut } from '../../api/errors'
import { useMe } from './useAuth'
import { SkeletonShell } from '../../components/ui'
import { isMoveAfterSave } from '../writing/moveAfterSave'

/** Shows its pages only to someone who is logged in. When a session ends, the
 * page that's open stays: there may be unsaved text on it. The next address that
 * someone goes to leads to the login. */
export default function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe()
  const { refetch } = me
  const location = useLocation()
  const { pathname } = location
  const isMove = isMoveAfterSave(useNavigationType(), location)

  // The address of the page that's open, if one is.
  const [open, setOpen] = useState<string>()
  const held = open !== pathname && !isMove && isLoggedOut(me.error)
  const nowOpen = held || me.data === undefined ? undefined : pathname
  if (open !== nowOpen) setOpen(nowOpen)

  // Most pages don't ask who is logged in, so this does, at each new address.
  // (For the first one useMe() has just asked, for a held one AskAgain does.)
  const asked = useRef(pathname)
  useEffect(() => {
    if (asked.current !== pathname && !held) void refetch()
    asked.current = pathname
  }, [pathname, held, refetch])

  if (me.isPending) {
    return <SkeletonShell />
  }
  if (me.isError && me.data === undefined) {
    return <Navigate to="/login" replace />
  }
  return held ? <AskAgain key={pathname} ask={refetch} /> : children
}

/** In the place of a page, after a check that said nobody is logged in. That may
 * be long ago, and they may have logged in since, in another tab or on the login
 * page. Any other answer opens the page. */
function AskAgain({ ask }: { ask: ReturnType<typeof useMe>['refetch'] }) {
  const [loggedOut, setLoggedOut] = useState(false)
  useEffect(() => {
    void ask().then(({ error }) => setLoggedOut(isLoggedOut(error)))
  }, [ask])
  return loggedOut ? <Navigate to="/login" replace /> : <SkeletonShell />
}
