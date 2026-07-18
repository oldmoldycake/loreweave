import { useEffect, useState } from 'react'
import { useIsFetching, useQuery } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router'
import { IconLoader2, IconSearch, IconSparkles } from '@tabler/icons-react'
import {
  listEntitiesOptions,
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
  Selvage,
  SkeletonCards,
} from '../../components/ui'
import SearchResults from '../search/SearchResults'
import { useWorldRole } from '../worlds/useWorldRole'
import BatchBar from './BatchBar'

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

  const setTypeKey = (key: string | null) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (key) next.set('type', key)
      else next.delete('type')
      return next
    })
  const setTagNames = (names: string[]) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('tag')
      for (const n of names) next.append('tag', n)
      return next
    })
  const [limit, setLimit] = useState(50)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  const tags = useQuery(listTagsOptions({ path: { world_id: worldId! } }))
  const entities = useQuery(
    listEntitiesOptions({
      path: { world_id: worldId! },
      query: {
        type: typeKey ?? undefined,
        tag: tagNames.length ? tagNames : undefined,
        limit,
      },
    }),
  )
  const typeById = new Map((types.data ?? []).map((t) => [t.id, t]))
  const toggleSelected = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const selectedEntities = (entities.data?.items ?? []).filter((e) =>
    selectedIds.has(e.id),
  )
  const searchFetching =
    useIsFetching({
      queryKey: searchWorldQueryKey({
        path: { world_id: worldId! },
        query: { q: trimmedSearch },
      }),
    }) > 0

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10">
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
            {(tags.data ?? [])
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
            (entities.data.items.length === 0 ? (
              <div className="rounded border border-dashed border-hairline px-6 py-10 text-center">
                <IconSparkles size={28} aria-hidden className="mx-auto mb-2 text-ink-faint" />
                <p className="text-sm text-ink-muted">
                  No entities yet — press "New entity" to add your first person, place or thing.
                </p>
              </div>
            ) : (
              <>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {entities.data.items.map((e) => {
                    const type = typeById.get(e.entity_type_id)
                    return (
                      <li key={e.id} className="relative">
                        {canEdit && (
                          <Checkbox
                            aria-label={`select ${e.name}`}
                            className="absolute top-3 left-3 z-10"
                            checked={selectedIds.has(e.id)}
                            onCheckedChange={() => toggleSelected(e.id)}
                          />
                        )}
                        <Link
                          to={`/worlds/${worldId}/entities/${e.id}`}
                          className={canEdit ? 'block h-full pl-6' : 'block h-full'}
                        >
                          <Card className="h-full transition-colors hover:border-primary/50">
                            <Selvage color={type?.color ?? 'var(--color-hairline)'}>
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
                                  {e.tags.map((t) => `#${t.name}`).join('  ')}
                                </p>
                              )}
                            </Selvage>
                          </Card>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
                <p className="text-xs text-ink-faint">
                  Showing {entities.data.items.length} of {entities.data.total}
                  {entities.data.items.length < entities.data.total &&
                    limit >= 200 &&
                    ' — refine filters to browse the rest'}
                </p>
                {entities.data.items.length < entities.data.total && limit < 200 && (
                  <Button
                    variant="ghost"
                    onClick={() => setLimit((l) => Math.min(l + 50, 200))}
                  >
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
