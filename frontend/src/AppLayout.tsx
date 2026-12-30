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
            <div className="flex items-center justify-between gap-3 px-[max(16px,5vw)] py-3">
              <Link to="/" className="font-display text-lg font-semibold tracking-tight text-ink">
                Loreweave
              </Link>
              {/* On a small phone only the name gives way. */}
              <div className="flex min-w-0 items-center gap-1.5 *:shrink-0 sm:gap-3">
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
                    className="shrink! truncate text-sm text-ink-muted hover:text-ink hover:underline"
                  >
                    {me.data.display_name}
                  </Link>
                )}
                <ThemeToggle />
                <Button variant="ghost" className="max-sm:px-1.5" onClick={() => logout.mutate({})}>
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
