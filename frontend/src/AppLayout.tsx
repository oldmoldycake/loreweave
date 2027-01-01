import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useMatch, useNavigate } from 'react-router'
import { logoutMutation } from './api/generated/@tanstack/react-query.gen'
import { useMe } from './features/auth/useAuth'
import { Button, ToastProvider, TooltipProvider } from './components/ui'
import ThemeToggle from './components/ThemeToggle'
import WorldTabBar from './components/WorldTabBar'
import WorldMood from './features/moods/WorldMood'

export default function AppLayout() {
  // The page to write on has a bar of its own, and wants the whole window.
  const isNew = useMatch('/worlds/:worldId/entities/new') !== null
  const isEdit = useMatch('/worlds/:worldId/entities/:entityId/edit') !== null
  const writing = isNew || isEdit

  return (
    <ToastProvider>
      <TooltipProvider delay={500}>
        <div className="flex h-dvh flex-col bg-ground">
          {!writing && <Header />}
          {!writing && <WorldTabBar />}
          <WorldMood />
          {/* `relative`, so that what is placed absolutely in a page scrolls with
              it. Against the document it would make that longer than the window.
              The scrollbar: one that only comes with a longer text would push
              the text aside. */}
          <main className={`relative min-h-0 flex-1 ${writing ? 'overflow-y-scroll' : 'overflow-y-auto'}`}>
            <Outlet />
          </main>
        </div>
      </TooltipProvider>
    </ToastProvider>
  )
}

function Header() {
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
    <header className="shrink-0 border-b border-hairline bg-surface">
      <div className="flex items-center justify-between gap-3 px-[max(16px,5vw)] py-3">
        <Link to="/" className="font-display text-lg font-semibold tracking-tight text-ink">
          Loreweave
        </Link>
        {/* On a small phone only the name gives way. */}
        <div className="flex min-w-0 items-center gap-1.5 *:shrink-0 sm:gap-3">
          {me.data?.is_admin && (
            <Link to="/admin" className="text-sm text-ink-muted hover:text-ink hover:underline">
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
  )
}
