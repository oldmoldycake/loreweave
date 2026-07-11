import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import {
  listEntitiesOptions,
  listEntityTypesOptions,
  listTagsOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText, Input } from '../../components/ui'
import SearchResults from '../search/SearchResults'
import { typeBadgeStyle } from './typeStyles'

export default function EntityBrowserPage() {
  const { worldId } = useParams()
  const [typeKey, setTypeKey] = useState<string | null>(null)
  const [tagNames, setTagNames] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const trimmedSearch = search.trim()

  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  const tags = useQuery(listTagsOptions({ path: { world_id: worldId! } }))
  const entities = useQuery(
    listEntitiesOptions({
      path: { world_id: worldId! },
      query: { type: typeKey ?? undefined, tag: tagNames.length ? tagNames : undefined },
    }),
  )
  const typeById = new Map((types.data ?? []).map((t) => [t.id, t]))

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-stone-900">Entities</h1>
        <Link to={`/worlds/${worldId}/entities/new`}>
          <Button>New entity</Button>
        </Link>
      </div>

      <Input
        placeholder="Search this world…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {trimmedSearch.length >= 2 ? (
        <SearchResults worldId={worldId!} query={trimmedSearch} />
      ) : (
        <>
          <section data-slot="filters" className="flex flex-wrap items-center gap-2">
            {(types.data ?? []).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTypeKey(typeKey === t.key ? null : t.key)}
                className={`rounded-full border px-3 py-1 text-sm transition-colors ${
                  typeKey === t.key
                    ? 'border-indigo-400 bg-indigo-50 text-indigo-700'
                    : 'border-stone-200 text-stone-600 hover:border-stone-300'
                }`}
              >
                {t.name}
              </button>
            ))}
            {types.isError && <ErrorText>Could not load entity types</ErrorText>}
            {(tags.data ?? [])
              .filter((t) => t.entity_count > 0)
              .map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() =>
                    setTagNames(
                      tagNames.includes(t.name)
                        ? tagNames.filter((n) => n !== t.name)
                        : [...tagNames, t.name],
                    )
                  }
                  className={`rounded-full border px-3 py-1 text-sm transition-colors ${
                    tagNames.includes(t.name)
                      ? 'border-emerald-400 bg-emerald-50 text-emerald-700'
                      : 'border-stone-200 text-stone-500 hover:border-stone-300'
                  }`}
                >
                  #{t.name}
                </button>
              ))}
            {tagNames.length > 0 && (
              <button
                type="button"
                className="text-xs text-stone-400 hover:text-stone-600"
                onClick={() => setTagNames([])}
              >
                clear tags
              </button>
            )}
          </section>

          {entities.isPending && <p className="text-sm text-stone-400">Loading…</p>}
          {entities.isError && <ErrorText>{errorDetail(entities.error)}</ErrorText>}
          {entities.isSuccess &&
            (entities.data.items.length === 0 ? (
              <p className="text-sm text-stone-500">No entities yet — create your first one.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {entities.data.items.map((e) => {
                  const type = typeById.get(e.entity_type_id)
                  return (
                    <li key={e.id}>
                      <Link to={`/worlds/${worldId}/entities/${e.id}`} className="block h-full">
                        <Card className="h-full transition-colors hover:border-indigo-300">
                          <div className="flex items-start justify-between gap-2">
                            <h2 className="font-medium text-stone-900">{e.name}</h2>
                            {type && (
                              <span
                                className="rounded-full px-2 py-0.5 text-xs font-medium"
                                style={typeBadgeStyle(type.color)}
                              >
                                {type.name}
                              </span>
                            )}
                          </div>
                          {e.summary && (
                            <p className="mt-1 line-clamp-2 text-sm text-stone-500">{e.summary}</p>
                          )}
                          {e.tags.length > 0 && (
                            <p className="mt-2 text-xs text-stone-400">
                              {e.tags.map((t) => `#${t.name}`).join('  ')}
                            </p>
                          )}
                        </Card>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            ))}
        </>
      )}
    </div>
  )
}
