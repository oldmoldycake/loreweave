import type { ReactNode } from 'react'
import { Navigate } from 'react-router'
import { useMe } from './useAuth'

export default function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe()

  if (me.isPending) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-stone-400">
        Loading…
      </div>
    )
  }
  if (me.isError) {
    return <Navigate to="/login" replace />
  }
  return children
}
