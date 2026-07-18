import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { NavLink, Outlet, useParams } from 'react-router'
import { publicGetWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import { SkeletonShell } from '../../components/ui'
import NotFoundPage from '../../components/NotFoundPage'
import ThemeToggle from '../../components/ThemeToggle'
import { PublicWorldContext } from './publicWorld'

const TABS = [
  { to: '', label: 'Entities', end: true },
  { to: 'graph', label: 'Graph', end: false },
  { to: 'timeline', label: 'Timeline', end: false },
] as const

function setMetaDescription(content: string) {
  let meta = document.querySelector('meta[name="description"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.setAttribute('name', 'description')
    document.head.appendChild(meta)
  }
  meta.setAttribute('content', content)
}

export default function PublicLayout() {
  const { worldSlug } = useParams()
  const world = useQuery({
    ...publicGetWorldOptions({ path: { world_slug: worldSlug! } }),
    retry: false,
  })

  useEffect(() => {
    if (!world.data) return
    document.title = `${world.data.name} · Loreweave`
    setMetaDescription(world.data.description)
  }, [world.data])

  if (world.isPending) return <SkeletonShell />
  if (world.isError) return <NotFoundPage />

  return (
    <PublicWorldContext.Provider value={world.data}>
      <div className="flex min-h-screen flex-col bg-ground">
        <header className="shrink-0 border-b border-hairline bg-surface">
          <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
            <span className="max-w-60 truncate font-display text-lg font-semibold tracking-tight text-ink">
              {world.data.name}
            </span>
            <ThemeToggle />
          </div>
        </header>
        <nav aria-label="World sections" className="shrink-0 border-b border-hairline bg-surface">
          <div className="mx-auto flex max-w-4xl items-center gap-5 overflow-x-auto px-4">
            {TABS.map((tab) => (
              <NavLink
                key={tab.label}
                to={`/p/${worldSlug}${tab.to ? `/${tab.to}` : ''}`}
                end={tab.end}
                className={({ isActive }) =>
                  `shrink-0 border-b-2 py-2.5 font-display text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                    isActive
                      ? 'border-dashed border-primary font-medium text-ink'
                      : 'border-transparent text-ink-muted hover:text-ink'
                  }`
                }
              >
                {tab.label}
              </NavLink>
            ))}
          </div>
        </nav>
        <main className="min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
        <footer className="shrink-0 border-t border-hairline bg-surface px-4 py-3 text-center text-xs text-ink-faint">
          Powered by Loreweave
        </footer>
      </div>
    </PublicWorldContext.Provider>
  )
}
