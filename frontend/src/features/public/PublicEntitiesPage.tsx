import { useEffect, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { IconLoader2, IconSearch, IconSparkles } from '@tabler/icons-react'
import {
  publicListEntitiesInfiniteOptions,
  publicSearchOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import {
  Badge,
  Button,
  Card,
  Chip,
  ErrorText,
  Input,
  Selvage,
  SkeletonCards,
  SkeletonRows,
} from '../../components/ui'
import { renderSnippet } from '../search/snippet'
import { publicMediaThumbUrl } from './urls'
import { usePublicWorld } from './publicWorld'

// Fixed per-page size for "Load more" — no ceiling on how much can be
// accumulated, mirroring EntityBrowserPage's Task 13 fix (list mode only;
// search stays capped by the API's own search limit).
const PAGE_SIZE = 50

export default function PublicEntitiesPage() {
  const world = usePublicWorld()
  const [searchParams, setSearchParams] = useSearchParams()
  const typeKey = searchParams.get('type')
  const [tagName, setTagName] = useState<string | null>(null)
  const urlQuery = searchParams.get('q') ?? ''
  // Local input echoes the URL; a 250ms debounce writes it back, same
  // pattern as the private EntityBrowserPage, so typing doesn't spam
  // history or fire a search per keystroke.
  const [searchInput, setSearchInput] = useState(urlQuery)
  useEffect(() => {
    setSearchInput(urlQuery)
  }, [urlQuery])
  useEffect(() => {
    const handle = setTimeout(() => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (searchInput.trim()) next.set('q', searchInput)
          else next.delete('q')
          return next
        },
        { replace: true },
      )
    }, 250)
    return () => clearTimeout(handle)
  }, [searchInput, setSearchParams])
  const trimmedSearch = urlQuery.trim()

  const setTypeKey = (key: string | null) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (key) next.set('type', key)
      else next.delete('type')
      return next
    })

  const entities = useInfiniteQuery({
    ...publicListEntitiesInfiniteOptions({
      path: { world_slug: world.slug },
      query: { type: typeKey ?? undefined, tag: tagName ? [tagName] : undefined, limit: PAGE_SIZE },
    }),
    enabled: trimmedSearch.length < 2,
    initialPageParam: 0,
    // pageParam is the offset to fetch; a query-key change (type or tag
    // filter) is a brand-new query in TanStack Query, so it naturally
    // restarts from page one — accumulated pages reset for free when a
    // chip changes.
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, page) => sum + page.items.length, 0)
      return loaded < lastPage.total ? loaded : undefined
    },
  })
  const search = useQuery({
    ...publicSearchOptions({
      path: { world_slug: world.slug },
      query: { q: trimmedSearch },
    }),
    enabled: trimmedSearch.length >= 2,
  })
  const items = entities.data?.pages.flatMap((page) => page.items) ?? []
  const total = entities.data?.pages.at(-1)?.total ?? 0
  const typeById = new Map(world.types.map((t) => [t.id, t]))

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <h1 className="font-display text-2xl font-semibold text-ink">Entities</h1>

      <div className="relative">
        <IconSearch
          size={16}
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-faint"
        />
        <Input
          className="pl-9"
          placeholder={`Search ${world.name}…`}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
      </div>

      {trimmedSearch.length >= 2 ? (
        <>
          {search.isPending && <SkeletonRows count={3} />}
          {search.isError && <ErrorText>{errorDetail(search.error)}</ErrorText>}
          {search.isSuccess &&
            (search.data.length === 0 ? (
              <p className="text-sm text-ink-muted">No matches for “{trimmedSearch}”.</p>
            ) : (
              <ul className="space-y-3">
                {search.data.map((r) => (
                  <li key={r.id}>
                    <Link to={`/p/${world.slug}/e/${r.slug}`} className="block">
                      <Card className="transition-colors hover:border-primary/50">
                        <h2 className="font-display font-medium text-ink">{r.name}</h2>
                        <p className="mt-1 text-sm text-ink-muted">{renderSnippet(r.snippet)}</p>
                      </Card>
                    </Link>
                  </li>
                ))}
              </ul>
            ))}
        </>
      ) : (
        <>
          <section data-slot="filters" className="flex flex-wrap items-center gap-2">
            {world.types.map((t) => (
              <Chip
                key={t.id}
                selected={typeKey === t.key}
                color={t.color}
                onClick={() => setTypeKey(typeKey === t.key ? null : t.key)}
              >
                {t.name}
              </Chip>
            ))}
            {world.tags.map((t) => (
              <Chip key={t} selected={tagName === t} onClick={() => setTagName(tagName === t ? null : t)}>
                #{t}
              </Chip>
            ))}
          </section>

          {entities.isPending && <SkeletonCards count={6} />}
          {entities.isError && <ErrorText>{errorDetail(entities.error)}</ErrorText>}
          {entities.isSuccess &&
            (items.length === 0 ? (
              <div className="rounded border border-dashed border-hairline px-6 py-10 text-center">
                <IconSparkles size={28} aria-hidden className="mx-auto mb-2 text-ink-faint" />
                <p className="text-sm text-ink-muted">Nothing here yet.</p>
              </div>
            ) : (
              <>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {items.map((e) => {
                    const type = typeById.get(e.entity_type_id)
                    return (
                      <li key={e.id}>
                        <Link to={`/p/${world.slug}/e/${e.slug}`} className="block h-full">
                          <Card className="h-full transition-colors hover:border-primary/50">
                            <div className="flex gap-3">
                              {e.portrait_media_id && (
                                <img
                                  src={publicMediaThumbUrl(world.slug, e.portrait_media_id)}
                                  alt={`${e.name} portrait`}
                                  className="h-12 w-12 shrink-0 rounded border border-hairline object-cover"
                                />
                              )}
                              <Selvage
                                color={type?.color ?? 'var(--color-hairline)'}
                                className="min-w-0 flex-1"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <h2 className="font-display font-medium text-ink">{e.name}</h2>
                                  {type && <Badge color={type.color}>{type.name}</Badge>}
                                </div>
                                {e.summary && (
                                  <p className="mt-1 line-clamp-2 font-prose text-sm text-ink-muted">
                                    {e.summary}
                                  </p>
                                )}
                                {e.tags.length > 0 && (
                                  <p className="mt-2 text-xs text-ink-faint">
                                    {e.tags.map((t) => `#${t}`).join('  ')}
                                  </p>
                                )}
                              </Selvage>
                            </div>
                          </Card>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
                <p className="text-xs text-ink-faint">
                  Showing {items.length} of {total}
                </p>
                {entities.hasNextPage && (
                  <Button
                    variant="ghost"
                    onClick={() => entities.fetchNextPage()}
                    disabled={entities.isFetchingNextPage}
                  >
                    {entities.isFetchingNextPage && (
                      <IconLoader2
                        size={14}
                        aria-hidden
                        className="animate-spin motion-reduce:animate-none"
                      />
                    )}
                    Load more
                  </Button>
                )}
              </>
            ))}
        </>
      )}
    </div>
  )
}
