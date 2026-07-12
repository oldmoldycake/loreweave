import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useNavigate } from 'react-router'
import { logoutMutation } from './api/generated/@tanstack/react-query.gen'
import { useMe } from './features/auth/useAuth'
import { Button } from './components/ui'
import ThemeToggle from './components/ThemeToggle'

export default function AppLayout() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const me = useMe()

  const logout = useMutation({
    ...logoutMutation(),
    onSuccess: () => {
      queryClient.clear()
      navigate('/login')
    },
  })

  return (
    <div className="min-h-screen bg-ground">
      <header className="border-b border-hairline bg-surface">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <Link to="/" className="font-display text-lg font-semibold tracking-tight text-ink">
            Loreweave
          </Link>
          <div className="flex items-center gap-3">
            {me.data && <span className="text-sm text-ink-muted">{me.data.display_name}</span>}
            <ThemeToggle />
            <Button variant="ghost" onClick={() => logout.mutate({})}>
              Log out
            </Button>
          </div>
        </div>
      </header>
      <main>
        <Outlet />
      </main>
    </div>
  )
}
