import type { ReactNode } from 'react'
import { Navigate } from 'react-router'
import { useMe } from './useAuth'
import { SkeletonShell } from '../../components/ui'

export default function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe()

  if (me.isPending) {
    return <SkeletonShell />
  }
  if (me.isError) {
    return <Navigate to="/login" replace />
  }
  return children
}
