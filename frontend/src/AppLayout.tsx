import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useNavigate } from 'react-router'
import { logoutMutation } from './api/generated/@tanstack/react-query.gen'
import { useMe } from './features/auth/useAuth'
import { Button, ToastProvider, TooltipProvider } from './components/ui'
import ThemeToggle from './components/ThemeToggle'
import WorldTabBar from './components/WorldTabBar'
import WorldMood from './features/moods/WorldMood'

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
    <ToastProvider>
      <TooltipProvider delay={500}>
        <div className="flex h-screen flex-col bg-ground">
          <header className="shrink-0 border-b border-hairline bg-surface">
            <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
              <Link to="/" className="font-display text-lg font-semibold tracking-tight text-ink">
                Loreweave
              </Link>
              <div className="flex items-center gap-3">
                {me.data?.is_admin && (
                  <Link
                    to="/admin"
                    className="text-sm text-ink-muted hover:text-ink hover:underline"
                  >
                    Admin
                  </Link>
                )}
                {me.data && (
                  <Link
                    to="/account"
                    title="Your account"
                    className="text-sm text-ink-muted hover:text-ink hover:underline"
                  >
                    {me.data.display_name}
                  </Link>
                )}
                <ThemeToggle />
                <Button variant="ghost" onClick={() => logout.mutate({})}>
                  Log out
                </Button>
              </div>
            </div>
          </header>
          <WorldTabBar />
          <WorldMood />
          <main className="min-h-0 flex-1 overflow-y-auto">
            <Outlet />
          </main>
        </div>
      </TooltipProvider>
    </ToastProvider>
  )
}
