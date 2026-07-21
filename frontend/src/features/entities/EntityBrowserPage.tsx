import { useEffect, useState } from 'react'
import { useInfiniteQuery, useIsFetching, useQuery } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router'
import { IconLoader2, IconSearch, IconSparkles } from '@tabler/icons-react'
import {
  listEntitiesInfiniteOptions,
  listEntityTypesOptions,
  listTagsOptions,
  searchWorldQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Chip,
  ErrorText,
  Input,
  SegmentedControl,
  Selvage,
  SkeletonCards,
} from '../../components/ui'
import { mediaThumbUrl } from '../media/urls'
import SearchResults from '../search/SearchResults'
import { useWorldRole } from '../worlds/useWorldRole'
import BatchBar from './BatchBar'

type EntitySort = 'name' | 'updated'

const SORT_OPTIONS: { value: EntitySort; label: string }[] = [
  { value: 'name', label: 'A–Z' },
  { value: 'updated', label: 'Recently edited' },
]
// Fixed per-page size for "Load more" — unlike the old growing `limit`, this
// never changes, so there is no ceiling on how much can be accumulated.
const PAGE_SIZE = 50

function readStoredSort(worldId: string): EntitySort {
  try {
    return localStorage.getItem(`loreweave.sort.${worldId}`) === 'updated' ? 'updated' : 'name'
  } catch {
    return 'name' // storage blocked (private mode) — fall back to the default
  }
}

export default function EntityBrowserPage() {
  const { worldId } = useParams()
  const { canEdit } = useWorldRole(worldId)
  const [searchParams, setSearchParams] = useSearchParams()
  const typeKey = searchParams.get('type')
  const tagNames = searchParams.getAll('tag')
  const urlQuery = searchParams.get('q') ?? ''
  // Local input echoes the URL; a 250ms debounce writes it back so typing
  // doesn't spam history or fire a search per keystroke.
  const [searchInput, setSearchInput] = useState(urlQuery)
  // Re-sync when urlQuery changes for a reason other than our own debounce
  // commit (e.g. back/forward). When the debounce is what changed urlQuery,
  // this is a same-value no-op React bails out of. When it's external
  // navigation, this both fixes the displayed value and — by changing
  // searchInput — retriggers the debounce effect below, whose cleanup
  // cancels any stale pending commit for the old text.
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

  const setTypeKey = (key: string | null) => {
    setSelectedIds(new Set())
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (key) next.set('type', key)
      else next.delete('type')
      return next
    })
  }
  const setTagNames = (names: string[]) => {
    setSelectedIds(new Set())
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('tag')
      for (const n of names) next.append('tag', n)
      return next
    })
  }
  const [sort, setSort] = useState<EntitySort>(() => readStoredSort(worldId!))
  // Defensive re-sync if this component instance is ever reused across a
  // worldId change without unmounting (React Router keeps the same instance
  // when two URLs match the same route element) — belt-and-braces alongside
  // the lazy useState initializer above, mirroring the searchInput re-sync
  // effect below.
  useEffect(() => {
    setSort(readStoredSort(worldId!))
  }, [worldId])
  const changeSort = (value: string) => {
    setSelectedIds(new Set())
    const next: EntitySort = value === 'updated' ? 'updated' : 'name'
    setSort(next)
    try {
      localStorage.setItem(`loreweave.sort.${worldId}`, next)
    } catch {
      // storage blocked: the choice still applies for this page's lifetime
    }
  }
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  // Filter chips want every tag, not a "page" of them — the listing's
  // upper bound (200) is a generous ceiling for a filter bar, well past
  // where chip UI would be usable anyway.
  const tags = useQuery(
    listTagsOptions({ path: { world_id: worldId! }, query: { limit: 200 } }),
  )
  const entities = useInfiniteQuery({
    ...listEntitiesInfiniteOptions({
      path: { world_id: worldId! },
      query: {
        type: typeKey ?? undefined,
        tag: tagNames.length ? tagNames : undefined,
        sort,
        limit: PAGE_SIZE,
      },
    }),
    initialPageParam: 0,
    // pageParam is the offset to fetch; a query-key change (filters/sort)
    // is a brand-new query in TanStack Query, so it naturally restarts
    // from page one — accumulated pages reset for free on sort/filter change.
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, page) => sum + page.items.length, 0)
      return loaded < lastPage.total ? loaded : undefined
    },
  })
  const items = entities.data?.pages.flatMap((page) => page.items) ?? []
  const total = entities.data?.pages.at(-1)?.total ?? 0
  const typeById = new Map((types.data ?? []).map((t) => [t.id, t]))
  const toggleSelected = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const selectedEntities = items.filter((e) => selectedIds.has(e.id))
  const searchFetching =
    useIsFetching({
      queryKey: searchWorldQueryKey({
        path: { world_id: worldId! },
        query: { q: trimmedSearch },
      }),
    }) > 0

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-semibold text-ink">Entities</h1>
        {canEdit && (
          <Link to={`/worlds/${worldId}/entities/new`}>
            <Button>New entity</Button>
          </Link>
        )}
      </div>

      <div className="relative">
        <IconSearch
          size={16}
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-faint"
        />
        <Input
          className="pl-9"
          placeholder="Search this world…"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        {trimmedSearch.length >= 2 && searchFetching && (
          <IconLoader2
            size={16}
            aria-hidden
            className="absolute top-1/2 right-3 -translate-y-1/2 animate-spin text-ink-faint motion-reduce:animate-none"
          />
        )}
      </div>

      {trimmedSearch.length >= 2 ? (
        <SearchResults worldId={worldId!} query={trimmedSearch} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <section data-slot="filters" className="flex flex-wrap items-center gap-2">
              {(types.data ?? []).map((t) => (
                <Chip
                  key={t.id}
                  selected={typeKey === t.key}
                  color={t.color}
                  onClick={() => setTypeKey(typeKey === t.key ? null : t.key)}
                >
                  {t.name}
                </Chip>
              ))}
              {types.isError && <ErrorText>Could not load entity types</ErrorText>}
              {(tags.data?.items ?? [])
                .filter((t) => t.entity_count > 0)
                .map((t) => (
                  <Chip
                    key={t.id}
                    selected={tagNames.includes(t.name)}
                    onClick={() =>
                      setTagNames(
                        tagNames.includes(t.name)
                          ? tagNames.filter((n) => n !== t.name)
                          : [...tagNames, t.name],
                      )
                    }
                  >
                    #{t.name}
                  </Chip>
                ))}
              {tagNames.length > 0 && (
                <button
                  type="button"
                  className="rounded text-xs text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  onClick={() => setTagNames([])}
                >
                  clear tags
                </button>
              )}
            </section>
            <SegmentedControl
              aria-label="sort"
              options={SORT_OPTIONS}
              value={sort}
              onValueChange={changeSort}
            />
          </div>

          {canEdit && selectedIds.size > 0 && (
            <BatchBar
              worldId={worldId!}
              selected={selectedEntities}
              onClear={() => setSelectedIds(new Set())}
            />
          )}

          {entities.isPending && <SkeletonCards count={6} />}
          {entities.isError && <ErrorText>{errorDetail(entities.error)}</ErrorText>}
          {entities.isSuccess &&
            (items.length === 0 ? (
              <div className="rounded border border-dashed border-hairline px-6 py-10 text-center">
                <IconSparkles size={28} aria-hidden className="mx-auto mb-2 text-ink-faint" />
                <p className="text-sm text-ink-muted">
                  No entities yet — press "New entity" to add your first person, place or thing.
                </p>
              </div>
            ) : (
              <>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {items.map((e) => {
                    const type = typeById.get(e.entity_type_id)
                    return (
                      <li key={e.id}>
                        <Link to={`/worlds/${worldId}/entities/${e.id}`} className="block h-full">
                          <Card className="h-full transition-colors hover:border-primary/50">
                            <div className="flex gap-3">
                              {e.portrait_media_id && (
                                <img
                                  src={mediaThumbUrl(worldId!, e.portrait_media_id)}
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
                                  <div className="flex shrink-0 items-center gap-2">
                                    {type && <Badge color={type.color}>{type.name}</Badge>}
                                    {canEdit && (
                                      // The card's own Link handles click-to-navigate, so a
                                      // click landing on the checkbox must never bubble to it
                                      // (stop it reaching the anchor's navigation handler) or
                                      // reach the anchor's native default action (prevent it too).
                                      <span
                                        onClick={(ev) => {
                                          ev.preventDefault()
                                          ev.stopPropagation()
                                        }}
                                      >
                                        <Checkbox
                                          aria-label={`select ${e.name}`}
                                          checked={selectedIds.has(e.id)}
                                          onCheckedChange={() => toggleSelected(e.id)}
                                        />
                                      </span>
                                    )}
                                  </div>
                                </div>
                                {e.summary && (
                                  <p className="mt-1 line-clamp-2 font-prose text-sm text-ink-muted">
                                    {e.summary}
                                  </p>
                                )}
                                {e.tags.length > 0 && (
                                  <div className="mt-2 flex flex-wrap gap-1">
                                    {e.tags.map((t) => (
                                      <Chip key={t.id}>#{t.name}</Chip>
                                    ))}
                                  </div>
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
