import type { ReactNode } from 'react'
import { Navigate } from 'react-router'
import { useMe } from './useAuth'
import { SkeletonShell } from '../../components/ui'

export default function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe()

  if (me.isPending) {
    return <SkeletonShell />
  }
  // Only without anyone known. If a later check fails, the page has to stay:
  // there may be unsaved text on it.
  if (me.isError && !me.data) {
    return <Navigate to="/login" replace />
  }
  return children
}
