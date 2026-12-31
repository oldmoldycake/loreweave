import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { NavLink, Outlet, useParams } from 'react-router'
import { publicGetWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import { publicGetWorld } from '../../api/generated/sdk.gen'
import { Button, Card, SkeletonShell, ToastProvider, TooltipProvider } from '../../components/ui'
import NotFoundPage from '../../components/NotFoundPage'
import ThemeToggle from '../../components/ThemeToggle'
import MemberBanner from './MemberBanner'
import { PublicHeadContext, type PublicHeadOverride } from './publicHead'
import { PublicWorldContext } from './publicWorld'
import { publicWorldCoverUrl } from './urls'

/** Thrown by the world query's custom queryFn below, carrying the HTTP
 * status so the render path can tell a real 404 (unpublished/nonexistent —
 * terminal) apart from a retryable failure (429, 5xx, network). The
 * generated client's default `throwOnError: true` path (see
 * publicGetWorldOptions) throws only the parsed response body — it
 * discards the Response object, so status never survives onto that thrown
 * error. Calling the un-throwing SDK function directly and inspecting
 * `response.status` ourselves is the only way to recover it without
 * guessing at an error shape the client doesn't provide. */
class PublicWorldFetchError extends Error {
  status: number | undefined
  constructor(status: number | undefined) {
    super(`public world fetch failed${status ? ` (${status})` : ''}`)
    this.status = status
  }
}

const TABS = [
  { to: '', label: 'Entities', end: true },
  { to: 'graph', label: 'Graph', end: false },
  { to: 'maps', label: 'Maps', end: false },
  { to: 'timeline', label: 'Timeline', end: false },
] as const

function upsertMetaDescription(content: string): {
  el: HTMLMetaElement
  created: boolean
  previousContent: string | null
} {
  let el = document.querySelector<HTMLMetaElement>('meta[name="description"]')
  const created = !el
  const previousContent = el?.getAttribute('content') ?? null
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute('name', 'description')
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
  return { el, created, previousContent }
}

export default function PublicLayout() {
  const { worldSlug } = useParams()
  const world = useQuery({
    ...publicGetWorldOptions({ path: { world_slug: worldSlug! } }),
    // Custom queryFn instead of the options helper's default: it needs the
    // response status (see PublicWorldFetchError above), which throwOnError
    // discards. Same queryKey as publicGetWorldOptions (spread above), so
    // this still shares a cache entry with anything else that reads the
    // world via that helper.
    queryFn: async ({ signal }) => {
      const { data, response } = await publicGetWorld({
        path: { world_slug: worldSlug! },
        signal,
      })
      if (!response || !response.ok) throw new PublicWorldFetchError(response?.status)
      return data!
    },
    // A 404 here (unpublished/nonexistent world) is terminal — retrying
    // can't succeed, it only delays falling back to NotFoundPage. Same
    // reasoning as useMe() and JoinPage's invitation-preview query. Other
    // failures (429, 5xx, network) ARE retryable, but only on explicit user
    // action (the Retry button below) — not via automatic retries here.
    retry: false,
  })

  // A nested leaf page (e.g. PublicEntityPage) can report a more specific
  // title/description via usePublicHeadOverride/PublicHeadContext — see
  // publicHead.ts for why this is state-driven rather than a second effect
  // independently mutating document.title: two effects racing to write the
  // same DOM state have an ordering bug (a child's effect fires before its
  // parent's on a simultaneous mount, so the parent — running second —
  // would always clobber the child's more specific title). Funneling
  // everything through this one effect below, reacting to state, avoids
  // that: this is the ONLY place in the public site that ever touches
  // document.title or the meta tag.
  const [override, setOverride] = useState<PublicHeadOverride>(null)

  useEffect(() => {
    if (!world.data) return
    const previousTitle = document.title
    const description = override?.description ?? world.data.description
    const { el, created, previousContent } = upsertMetaDescription(description)
    document.title = override?.title ?? `${world.data.name} · Loreweave`

    // Restore whatever was here before this world's tab was open — this
    // component doesn't own the document outside its own lifetime.
    return () => {
      document.title = previousTitle
      if (created) el.remove()
      else if (previousContent !== null) el.setAttribute('content', previousContent)
    }
  }, [world.data, override?.title, override?.description])

  if (world.isPending) return <SkeletonShell />
  if (world.isError) {
    // Privacy model: unpublished = nonexistent, so ONLY a real 404 gets the
    // pinned NotFoundPage. Anything else (429 from the public rate limiter,
    // 5xx, a network error) is a retryable condition, not evidence the
    // world doesn't exist — telling a throttled visitor "this page doesn't
    // exist" is both wrong and a dead end (Retry-After was never surfaced).
    const status =
      world.error instanceof PublicWorldFetchError ? world.error.status : undefined
    if (status === 404) return <NotFoundPage />
    return (
      <div className="flex min-h-screen items-center justify-center bg-ground px-4">
        <Card className="w-full max-w-md text-center">
          <h1 className="mb-2 font-display text-xl font-semibold text-ink">
            This world is temporarily unavailable.
          </h1>
          <p className="mb-4 text-sm text-ink-muted">Please try again in a moment.</p>
          <Button type="button" onClick={() => world.refetch()}>
            Retry
          </Button>
        </Card>
      </div>
    )
  }

  return (
    // Base UI's Toast/Tooltip primitives need these ancestor providers —
    // AppLayout mounts the same pair once for every private page (see
    // components/ui/Toast.tsx and Tooltip.tsx). Public leaf pages share code
    // with their private counterparts (GraphPage's useGraphData calls
    // useToast() unconditionally, for its node-expand error path), so this
    // layout needs the same parity or any shared component that reaches for
    // toast/tooltip context crashes the whole root — there's no error
    // boundary anywhere in the app to contain it.
    <ToastProvider>
      <TooltipProvider delay={500}>
        <PublicWorldContext.Provider value={world.data}>
          <PublicHeadContext.Provider value={setOverride}>
            <div className="flex h-screen flex-col bg-ground">
              <MemberBanner worldSlug={worldSlug!} />
              <header className="shrink-0 border-b border-hairline bg-surface">
                {/* Cover hero: original art, only once the worker has it ready.
                    No cover (or still pending/failed) degrades to the plain
                    title bar below — never a gray placeholder. */}
                {world.data.cover_status === 'ready' && (
                  <div className="mx-auto max-w-4xl px-4 pt-3">
                    <img
                      src={publicWorldCoverUrl(worldSlug!, world.data.cover_version)}
                      alt=""
                      className="aspect-[3/1] w-full rounded object-cover"
                    />
                  </div>
                )}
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
                <a
                  href="https://github.com/OldMoldyCake/loreweave"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-ink hover:underline"
                >
                  Powered by Loreweave
                </a>
              </footer>
            </div>
          </PublicHeadContext.Provider>
        </PublicWorldContext.Provider>
      </TooltipProvider>
    </ToastProvider>
  )
}
