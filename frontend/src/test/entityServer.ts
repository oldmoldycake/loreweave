import { act } from '@testing-library/react'
import { vi } from 'vitest'
import type { EntityOut, FieldDefinitionOut } from '../api/generated/types.gen'
import { jsonResponse } from './helpers'

export const TYPES = ['Person', 'Place'].map((name, sort_order) => ({
  id: `t-${name.toLowerCase()}`, key: name.toLowerCase(), name, icon: 'user', color: '#3e5ba9', is_builtin: true, sort_order,
  entity_count: 0,
}))
export const field = (id: string, type: string, field_type: string, config = {}) => ({
  id, entity_type_id: type, key: id, label: id, field_type, config, required: false, sort_order: 0,
  created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
}) as FieldDefinitionOut
export const NO_DATES = {
  start_era_id: null, start_year: null, start_month: null, start_day: null,
  end_era_id: null, end_year: null, end_month: null, end_day: null,
}
export const entity = (over: Partial<EntityOut> = {}): EntityOut => ({
  id: 'e1', entity_type_id: 't-person', name: 'Mira', slug: 'mira', summary: '', body: 'one',
  dev_notes: '', hidden_from_public: false, custom_fields: { 'f-age': 33 }, ...NO_DATES, tags: [],
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
  ...over,
})
export const OLD = {
  number: 1, created_at: '2026-07-11T12:00:00Z', author: 'Ana', previous: null, ...NO_DATES,
  entity_type_id: 't-person', name: 'Mirabel', summary: '', body: 'none', dev_notes: '',
  custom_fields: {},
}

type Json = Record<string, unknown>
type Refusal = { status: number; detail: string } | 'offline'

/** Fails once nobody wants the answer anymore, as fetch() does. */
const dropped = (signal: AbortSignal) =>
  new Promise<never>((_, fail) =>
    signal.addEventListener('abort', () => fail(signal.reason as Error)),
  )

/** A server with the world w1, and w2 with the same in it. Tests change what it
 * has, as another tab would, make it refuse things and hold back its answers. */
export function serve() {
  const held: Record<string, Promise<void>> = {}
  const server = {
    types: TYPES as unknown[],
    fields: {
      't-person': [field('f-age', 't-person', 'number')],
      't-place': [field('f-size', 't-place', 'text')],
    } as Record<string, FieldDefinitionOut[]>,
    entities: { e1: entity(), e2: entity({ id: 'e2', name: 'Tomas', body: 'two' }) } as Record<string, EntityOut>,
    versions: { 1: OLD } as Record<string, Json>,
    calendars: [] as unknown[],
    /** What the person may do in the world. */
    role: 'owner',
    published: false,
    /** Relationships, from and to these ids. */
    edges: [] as { source: string; target: string }[],
    refuse: {} as Record<string, Refusal>,
    trims: false,
    /** Which entities the world is too large for: its overview is without them. */
    beyond: [] as string[],
    /** The route that answers with nonsense. */
    garbles: '',
    asked: [] as string[],
    searched: [] as string[],
    sent: [] as { route: string; body: Json }[],
    /** Works on the request at once, but answers only when told to. */
    hold(route: string) {
      let answer!: () => void
      held[route] = new Promise((resolve) => (answer = resolve))
      return async () => {
        delete held[route]
        await act(async () => answer())
      }
    },
  }

  /** Like the real one it also finds what only mentions `q`, the names first. */
  function search(q: string) {
    const has = (text: string) => text.toLowerCase().includes(q.toLowerCase())
    return Object.values(server.entities)
      .filter(({ name, summary, body }) => has(`${name} ${summary} ${body}`))
      .sort((a, b) => Number(has(b.name)) - Number(has(a.name)))
      .map(({ id, name, slug, entity_type_id }) => ({
        id, name, slug, entity_type_id, rank: 1, snippet: '',
      }))
  }

  function answer(route: string, body: Json, q: string): unknown {
    const [method, path] = route.split(' ')
    const [, , id, part, number] = path.split('/')
    if (path === '/api/auth/me') return { id: 'u1', display_name: 'Ana', is_admin: false }
    if (path === '/entities/types') return server.types
    if (path.startsWith('/entities/types/')) return server.fields[part]
    if (path === '/entities' && method === 'GET')
      return { items: Object.values(server.entities), total: Object.keys(server.entities).length }
    if (path === '/entities')
      return (server.entities.e9 = entity({ custom_fields: {}, ...body, id: 'e9' }))
    if (path === '/graph/overview')
      return {
        nodes: Object.values(server.entities).filter((e) => !server.beyond.includes(e.id)),
        edges: server.edges, mentions: [], truncated: server.beyond.length > 0,
      }
    if (path === '/calendars') return server.calendars
    if (path === '/search') return search(q)
    if (path === '')
      return {
        id: 'w1', name: 'Aria', slug: 'aria', published: server.published, mood: 'ember',
        role: server.role, cover_status: null,
        entity_count: Object.keys(server.entities).length,
      }
    if (part === 'versions') return server.versions[number]
    const was = server.entities[id]
    if (part === 'tags') {
      const { add = [], remove = [] } = body as { add?: string[]; remove?: string[] }
      const tags = [...new Set([...was.tags.map((tag) => tag.name), ...add])]
        .filter((name) => !remove.includes(name))
        .sort()
        .map((name) => ({ id: name, name }))
      server.entities[id] = { ...was, tags }
      return tags
    }
    if (part === 'slug')
      return (server.entities[id] = { ...was, slug: was.name.toLowerCase(), slug_outdated: false })
    if (method === 'PATCH') {
      const custom = { ...was.custom_fields, ...(body.custom_fields as Json) }
      const known = server.fields[(body.entity_type_id as string) ?? was.entity_type_id]
      server.entities[id] = {
        ...was,
        ...body,
        ...(server.trims && { name: String(body.name).trim() }),
        ...('name' in body && { slug_outdated: String(body.name).toLowerCase() !== was.slug }),
        // As the server does: null clears, and other types' fields go.
        custom_fields: Object.fromEntries(
          Object.entries(custom).filter(([k, v]) => v !== null && known.some((d) => d.id === k)),
        ),
      }
    }
    return server.entities[id]
  }

  vi.stubGlobal('fetch', async (request: Request) => {
    const { pathname, searchParams } = new URL(request.url)
    const route = `${request.method} ${pathname.replace('/api/worlds/w1', '')}`
    const q = searchParams.get('q') ?? ''
    const body = JSON.parse((await request.text()) || '{}')
    if (request.method === 'GET') server.asked.push(route)
    else server.sent.push({ route, body })
    if (route === 'GET /search') server.searched.push(q)
    const refusal = server.refuse[route]
    const response =
      refusal && refusal !== 'offline'
        ? jsonResponse({ detail: refusal.detail }, refusal.status)
        : jsonResponse(refusal || server.garbles === route ? {} : (answer(route.replace('/api/worlds/w2', ''), body, q) ?? null))
    await Promise.race([held[route], dropped(request.signal)])
    if (refusal === 'offline') throw new TypeError('Failed to fetch')
    return response
  })
  return server
}

