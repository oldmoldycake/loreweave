import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Link, Route, Routes, useLocation, useParams } from 'react-router'
import {
  getEntityQueryKey,
  getEntityVersionQueryKey,
  listEntitiesOptions,
  listFieldDefinitionsQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import { entity, field, OLD, serve, TYPES } from '../../test/entityServer'
import { renderWithProviders } from '../../test/helpers'
import { useClothWorld } from '../cloth/useClothWorld'
import LeaveWarning from './LeaveWarning'
import { useEntityDraft } from './useEntityDraft'

const ENTITY_KEY = getEntityQueryKey({ path: { world_id: 'w1', entity_id: 'e1' } })
const VERSION_KEY = getEntityVersionQueryKey({ path: { world_id: 'w1', entity_id: 'e1', number: 1 } })
const FIELDS_KEY = listFieldDefinitionsQueryKey({ path: { world_id: 'w1', type_id: 't-person' } })

let server: ReturnType<typeof serve>
beforeEach(() => {
  server = serve()
  statuses = []
  drawn = []
})
afterEach(() => vi.unstubAllGlobals())

let hook: ReturnType<typeof useEntityDraft>
let statuses: string[]
/** Every time the page was drawn: at which address, and with which id. */
let drawn: { at: string; id: number }[]
let client: QueryClient

function Page() {
  const { worldId, entityId } = useParams()
  hook = useEntityDraft(worldId!, entityId)
  statuses.push(hook.status)
  const { pathname, search } = useLocation()
  drawn.push({ at: pathname.replace('/worlds/w1/entities', '') + search, id: hook.id })
  return (
    <>
      <p>the page</p>
      <Link to="/elsewhere">Away</Link>
      <LeaveWarning when={hook.dirty} />
    </>
  )
}

function Client() {
  client = useQueryClient()
  return null
}

function open(route: string) {
  return renderWithProviders(
    <>
      <Client />
      <Routes>
        <Route path="/worlds/:worldId/entities/new" element={<Page />} />
        <Route path="/worlds/:worldId/entities/:entityId/edit" element={<Page />} />
        <Route path="/elsewhere" element={<p>elsewhere</p>} />
      </Routes>
    </>,
    { route: `/worlds/w1/entities${route}` },
  ).router
}

/** Opens the page and waits until it can be written on. */
async function start(route: string) {
  const router = open(route)
  await waitFor(() => expect(hook.status).toBe('ready'))
  await waitFor(() => expect(hook.definitions).not.toEqual([]))
  return router
}

const write = (patch: Parameters<typeof hook.change>[0]) => act(() => hook.change(patch))
const save = () => act(() => hook.save())
const routes = () => server.sent.map((s) => s.route)
const go = (router: ReturnType<typeof open>, to: string, options = {}) =>
  act(() => router.navigate(`/worlds/w1/entities${to}`, options))

/** Starts a save whose answer is held back. */
async function startSaving(route: string) {
  const answer = server.hold(route)
  let result!: ReturnType<typeof hook.save>
  await act(async () => void (result = hook.save()))
  return { answer, result }
}

describe('opening', () => {
  it('fills in the entity, with nothing unsaved', async () => {
    server.entities.e1 = entity({ hidden_from_public: true, tags: [{ id: 'x', name: 'sea' }] })
    open('/e1/edit')
    expect(hook).toMatchObject({ status: 'loading', dirty: false, saved: undefined })
    // Nothing to write on or save yet.
    write({ body: 'too early' })
    expect(await save()).toBeNull()
    await waitFor(() => expect(hook.status).toBe('ready'))
    expect(hook.draft).toMatchObject({
      typeId: 't-person', name: 'Mira', body: 'one', fields: { 'f-age': 33 }, tags: ['sea'], hidden: true,
    })
    expect(hook).toMatchObject({ dirty: false, saving: false, error: null, problem: null })
    expect(hook.saved?.id).toBe('e1')
    expect(server.sent).toEqual([])
  })

  it('waits for what the server says now, if the browser still has an older copy', async () => {
    const router = open('/elsewhere')
    await act(() => router.navigate('/elsewhere'))
    client.setQueryData(ENTITY_KEY, entity())
    server.entities.e1.body = 'one, and a chapter from another tab'
    await go(router, '/e1/edit')
    await waitFor(() => expect(hook.status).toBe('ready'))
    expect(hook.draft.body).toBe('one, and a chapter from another tab')
  })

  it('does the same for an old version, as its dates move with the calendars', async () => {
    const router = open('/elsewhere')
    client.setQueryData(VERSION_KEY, { ...OLD, start_era_id: 'era-1', start_year: 1000 })
    server.versions[1] = { ...OLD, start_era_id: 'era-2', start_year: 1018 }
    const answer = server.hold('GET /entities/e1/versions/1')
    await go(router, '/e1/edit?version=1')
    await waitFor(() => expect(client.getQueryState(ENTITY_KEY)?.status).toBe('success'))
    expect(hook.status).toBe('loading')
    await answer()
    await waitFor(() => expect(hook.status).toBe('ready'))
    expect(hook.draft.dates).toMatchObject({ se: 'era-2', sy: '1018' })
    expect(hook.version).toMatchObject({ start_year: 1018 })
  })

  it('has no use for an old copy of a version that cannot be loaded anymore', async () => {
    const router = open('/elsewhere')
    client.setQueryData(VERSION_KEY, OLD)
    server.refuse['GET /entities/e1/versions/1'] = 'offline'
    await go(router, '/e1/edit?version=1')
    await waitFor(() => expect(hook.status).toBe('failed'))
    expect(hook.error).toBe('Could not load this version')
  })

  it('starts from an old version, and from ?name=', async () => {
    const router = await start('/e1/edit?version=1')
    expect(hook.version).toMatchObject({ number: 1 })
    expect(hook.draft).toMatchObject({ name: 'Mirabel', body: 'none' })
    expect(hook.dirty).toBe(false)

    await go(router, '/new?name=The%20Keeper')
    await waitFor(() => expect(hook.status).toBe('ready'))
    expect(hook.draft).toMatchObject({ name: 'The Keeper', body: '', typeId: 't-person' })
    expect(hook.version).toBeUndefined()
    expect(hook.dirty).toBe(false)
  })

  it.each([
    ['GET /entities/e1', '/e1/edit', { status: 404, detail: 'Entity not found' }, 'Entity not found'],
    ['GET /entities/e1', '/e1/edit', 'offline', 'Could not load this entity — try reloading.'],
    ['GET /entities/e1/versions/7', '/e1/edit?version=7', { status: 404, detail: 'Version not found' }, 'Version not found'],
    ['GET /entities/types', '/new', 'offline', 'Could not load entity types — try reloading.'],
  ] as const)('is of no use without %s', async (route, address, refusal, error) => {
    server.refuse[route] = refusal
    open(address)
    await waitFor(() => expect(hook.status).toBe('failed'))
    expect(hook.error).toBe(error)
    expect(await save()).toBeNull()
    expect(server.sent).toEqual([])
  })

  it('can write in an entity whose type and fields do not load, and leaves those alone', async () => {
    server.refuse['GET /entities/types'] = 'offline'
    server.refuse['GET /entities/types/t-person/fields'] = 'offline'
    open('/e1/edit')
    await waitFor(() => expect(hook.status).toBe('ready'))
    await waitFor(() => expect(hook.error).toBe('Could not load entity types — try reloading.'))
    write({ body: 'one two' })
    server.refuse = {}
    expect(await save()).toMatchObject({ body: 'one two', custom_fields: { 'f-age': 33 } })
    expect(server.sent).toEqual([{ route: 'PATCH /entities/e1', body: { body: 'one two' } }])
    // Saving asks for them again.
    await waitFor(() => expect(hook.definitions).toHaveLength(1))
    expect(hook).toMatchObject({ error: null, dirty: false, types: TYPES })
  })
})

describe('the type and its fields', () => {
  beforeEach(() => {
    server.fields['t-person'].push(field('f-state', 't-person', 'text', { default: 'alive' }))
    server.fields['t-place'][0].config = { default: 'small' }
  })

  it('fills in the defaults of a new entity, which are not unsaved', async () => {
    await start('/new')
    await waitFor(() => expect(hook.draft.fields).toEqual({ 'f-state': 'alive' }))
    expect(hook.dirty).toBe(false)
    write({ name: 'Mira', fields: { 'f-state': 'gone' } })
    write({ typeId: 't-place' })
    await waitFor(() => expect(hook.draft.fields).toEqual({ 'f-size': 'small' }))
    expect(hook).toMatchObject({ dirty: true, draft: { name: 'Mira' } })
    write({ typeId: 't-person', name: '' })
    expect(hook.draft.fields).toEqual({ 'f-state': 'alive' })
    expect(hook.dirty).toBe(false)
  })

  it('fills in the stored values of an existing one, and no defaults', async () => {
    await start('/e1/edit')
    expect(hook.draft.fields).toEqual({ 'f-age': 33 })
    write({ body: 'one two', fields: { 'f-age': 34 } })
    write({ typeId: 't-place' })
    await waitFor(() => expect(hook.definitions[0]?.id).toBe('f-size'))
    expect(hook.draft).toMatchObject({ fields: {}, body: 'one two' })
    expect(hook.dirty).toBe(true)
    write({ typeId: 't-person' })
    expect(hook.draft.fields).toEqual({ 'f-age': 33 })
  })

  it('keeps what was typed when the same type is picked, or its fields are fetched again', async () => {
    await start('/new')
    await waitFor(() => expect(hook.draft.fields).toEqual({ 'f-state': 'alive' }))
    write({ fields: { 'f-state': 'lost at sea' } })
    write({ typeId: 't-person' })
    server.fields['t-person'] = [field('f-state', 't-person', 'text', { default: 'unknown' })]
    await act(() => client.invalidateQueries())
    await waitFor(() => expect(hook.definitions).toHaveLength(1))
    expect(hook.draft.fields).toEqual({ 'f-state': 'lost at sea' })
  })

  it('saves a new entity without waiting for its fields; the defaults follow, unsaved', async () => {
    const answer = server.hold('GET /entities/types/t-person/fields')
    open('/new?name=Mira')
    await waitFor(() => expect(hook.status).toBe('ready'))
    expect(await save()).toMatchObject({ id: 'e9' })
    expect(server.sent[0].body.custom_fields).toEqual({})
    expect(hook.dirty).toBe(false)
    await answer()
    await waitFor(() => expect(hook.draft.fields).toEqual({ 'f-state': 'alive' }))
    expect(hook.dirty).toBe(true)
    await save()
    expect(server.sent[1]).toEqual({
      route: 'PATCH /entities/e9',
      body: { entity_type_id: 't-person', custom_fields: { 'f-state': 'alive' } },
    })
  })

  it('puts late defaults only where nothing was typed', async () => {
    const router = open('/elsewhere')
    await act(() => router.navigate('/elsewhere'))
    client.setQueryData(FIELDS_KEY, [...server.fields['t-person']])
    server.fields['t-person'].push(field('f-new', 't-person', 'text', { default: 'new' }))
    const answer = server.hold('GET /entities/types/t-person/fields')
    await go(router, '/new')
    await waitFor(() => expect(hook.definitions).toHaveLength(2))
    write({ fields: { 'f-state': 'lost at sea' } })
    await answer()
    await waitFor(() =>
      expect(hook.draft.fields).toEqual({ 'f-state': 'lost at sea', 'f-new': 'new' }),
    )
  })

  it('can write without the fields, and says that they are missing', async () => {
    server.refuse['GET /entities/types/t-person/fields'] = { status: 500, detail: 'broken' }
    open('/e1/edit')
    await waitFor(() =>
      expect(hook.error).toBe('Could not load the fields of this type — try reloading.'),
    )
    expect(hook.status).toBe('ready')
  })

  it('does not touch stored fields it has not seen the definitions of', async () => {
    server.hold('GET /entities/types/t-person/fields')
    open('/e1/edit')
    await waitFor(() => expect(hook.status).toBe('ready'))
    write({ body: 'one two' })
    await save()
    expect(server.sent[0].body).toEqual({ body: 'one two' })
    expect(server.entities.e1.custom_fields).toEqual({ 'f-age': 33 })
    expect(hook).toMatchObject({ dirty: false, draft: { fields: { 'f-age': 33 } } })
  })

  it('sends the fields of the type picked last, also with a `save` from before', async () => {
    // As a key binding of the editor keeps it, which is made once.
    const router = open('/e1/edit')
    const kept = hook.save
    await waitFor(() => expect(hook.definitions).toHaveLength(2))
    write({ fields: { 'f-age': '1e400' } })
    await act(() => kept())
    expect(hook.problem?.where).toBe('fields')

    write({ typeId: 't-place' })
    await waitFor(() => expect(hook.definitions[0]?.id).toBe('f-size'))
    write({ fields: { 'f-size': 'huge' } })
    await act(() => kept())
    expect(server.sent).toEqual([
      {
        route: 'PATCH /entities/e1',
        body: { entity_type_id: 't-place', custom_fields: { 'f-size': 'huge' } },
      },
    ])
    expect(hook).toMatchObject({ dirty: false, draft: { fields: { 'f-size': 'huge' } } })

    await go(router, '/e2/edit')
    await waitFor(() => expect(hook.status).toBe('ready'))
    write({ body: 'two three' })
    await act(() => kept())
    expect(server.sent[1]).toEqual({ route: 'PATCH /entities/e2', body: { body: 'two three' } })
    expect(hook.save).toBe(kept)
  })

  it('saves in the world that is open by now, also with a `save` from before', async () => {
    const router = await start('/e1/edit')
    const kept = hook.save
    await act(() => router.navigate('/worlds/w2/entities/e2/edit'))
    await waitFor(() => expect(hook).toMatchObject({ status: 'ready', draft: { body: 'two' } }))
    write({ body: 'two three' })
    await act(() => kept())
    expect(server.sent).toEqual([
      { route: 'PATCH /api/worlds/w2/entities/e2', body: { body: 'two three' } },
    ])
  })

  it('restores a field that the list of fields does not have yet', async () => {
    server.versions[1] = { ...OLD, custom_fields: { 'f-home': 'the sea' } }
    await start('/e1/edit?version=1')
    server.fields['t-person'].push(field('f-home', 't-person', 'text'))
    const route = server.asked.find((asked) => asked.includes('/types/t-person'))!
    const answer = server.hold(route)
    act(() => void client.invalidateQueries({ queryKey: FIELDS_KEY }))
    await save()
    expect(server.sent[0].body.custom_fields).toMatchObject({ 'f-home': 'the sea' })
    await answer()
    expect(hook).toMatchObject({ dirty: false, draft: { fields: { 'f-home': 'the sea' } } })
  })

  it('sends the fields of a type that was picked in the same moment', async () => {
    await start('/e1/edit')
    await act(async () => {
      hook.change({ typeId: 't-place' })
      hook.change({ fields: { 'f-size': 'huge' } })
      await hook.save()
    })
    expect(server.sent[0].body.custom_fields).toEqual({ 'f-size': 'huge' })
    expect(hook.draft.fields).toEqual({ 'f-size': 'huge' })
  })

  it('can be saved after a field was deleted that something was typed into', async () => {
    await start('/e1/edit')
    write({ body: 'one two', fields: { 'f-age': 34 } })
    server.fields['t-person'] = []
    server.refuse['PATCH /entities/e1'] = { status: 422, detail: 'Unknown field definition: f-age' }
    expect(await save()).toBeNull()
    expect(hook.error).toBe('Unknown field definition: f-age')
    await waitFor(() => expect(hook.definitions).toEqual([]))
    server.refuse = {}
    expect(await save()).toMatchObject({ body: 'one two' })
    expect(server.sent[1].body).toEqual({ body: 'one two' })
    expect(hook.dirty).toBe(false)
  })
})

describe('saving', () => {
  it('stops at a missing name, a bad number and a bad date', async () => {
    await start('/new')
    write({ name: ' ' })
    expect(await save()).toBeNull()
    expect(hook.problem).toEqual({ where: 'name', message: 'Name is required.' })
    write({ body: 'x' })
    expect(hook.problem).not.toBeNull()
    write({ name: 'Mira', fields: { 'f-age': '1e400' } })
    expect(hook.problem).toBeNull()

    await save()
    expect(hook.problem).toEqual({ where: 'fields', message: 'Number fields must be finite numbers' })
    write({ typeId: 't-place' })
    expect(hook.problem).toBeNull()

    write({ dates: { ...hook.draft.dates, sy: 'abc' } })
    await save()
    expect(hook.problem).toEqual({ where: 'dates', message: 'Date parts must be numbers' })
    write({ dates: { ...hook.draft.dates, sy: '' } })
    expect(hook.problem).toBeNull()
    expect(server.sent).toEqual([])
  })

  it('sends hidden with the first request', async () => {
    await start('/new')
    write({ name: 'Mira', hidden: true })
    await save()
    expect(server.sent).toHaveLength(1)
    expect(server.sent[0]).toMatchObject({ route: 'POST /entities', body: { hidden_from_public: true } })
    write({ hidden: false })
    await save()
    expect(server.sent[1]).toEqual({ route: 'PATCH /entities/e9', body: { hidden_from_public: false } })
  })

  it('makes one entity when saved twice in a row', async () => {
    await start('/new')
    write({ name: 'Mira' })
    let results: unknown[] = []
    await act(async () => {
      results = await Promise.all([hook.save(), hook.save()])
    })
    expect(results).toEqual([expect.objectContaining({ id: 'e9' }), null])
    // Nor does the next one make another, even if the page is still at `new`.
    write({ body: 'She waits.' })
    await save()
    expect(routes()).toEqual(['POST /entities', 'PATCH /entities/e9'])
  })

  it('saves what was changed in the same moment', async () => {
    await start('/e1/edit')
    await act(async () => {
      hook.change({ body: 'one two' })
      await hook.save()
    })
    expect(server.sent[0].body).toEqual({ body: 'one two' })
  })

  it('keeps what is typed while a save is running', async () => {
    await start('/e1/edit')
    write({ body: 'one' })
    const { answer, result } = await startSaving('PATCH /entities/e1')
    expect(hook.saving).toBe(true)
    write({ body: 'one two' })
    expect(await save()).toBeNull()
    await answer()
    expect(await result).toMatchObject({ body: 'one' })
    expect(hook).toMatchObject({ saving: false, dirty: true, draft: { body: 'one two' } })

    // Saving again right after sends the rest.
    expect(await save()).toMatchObject({ body: 'one two' })
    expect(server.sent[1].body).toEqual({ body: 'one two' })
    expect(hook.dirty).toBe(false)
  })

  it('takes over what the server made of it, where nothing was typed since', async () => {
    await start('/e1/edit')
    server.trims = true
    write({ name: ' Mira K ', summary: 'A' })
    const { answer } = await startSaving('PATCH /entities/e1')
    write({ summary: 'A keeper' })
    await answer()
    expect(hook.draft).toMatchObject({ name: 'Mira K', summary: 'A keeper' })
    expect(hook.dirty).toBe(true)
    write({ summary: 'A' })
    expect(hook.dirty).toBe(false)
  })

  it('saves tags after the entity, and can try only those again', async () => {
    await start('/new')
    write({ name: 'Mira', tags: ['sea', 'keeper'] })
    server.refuse['PATCH /entities/e9/tags'] = { status: 422, detail: 'Tag name must be 1-100 characters' }
    expect(await save()).toBeNull()
    expect(hook).toMatchObject({
      error: 'Saved, but not the tags: Tag name must be 1-100 characters',
      dirty: true,
      saving: false,
      saved: { id: 'e9', tags: [] },
    })
    write({ body: 'She waits.' })
    server.refuse = {}
    expect(await save()).toMatchObject({ id: 'e9', body: 'She waits.', tags: [{ name: 'keeper' }, { name: 'sea' }] })
    expect(server.sent.slice(2)).toEqual([
      { route: 'PATCH /entities/e9', body: { body: 'She waits.' } },
      { route: 'PATCH /entities/e9/tags', body: { add: ['sea', 'keeper'], remove: [] } },
    ])
    expect(hook).toMatchObject({ error: null, dirty: false, draft: { tags: ['keeper', 'sea'] } })
  })

  it('sends tags only if they differ, and keeps the ones added meanwhile', async () => {
    server.entities.e1.tags = [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }]
    await start('/e1/edit')
    write({ tags: ['b', 'a'] })
    expect(hook.dirty).toBe(false)
    await save()
    expect(routes()).toEqual(['PATCH /entities/e1'])

    write({ tags: ['a', 'b', 'c'] })
    const { answer } = await startSaving('PATCH /entities/e1/tags')
    write({ tags: ['a', 'b', 'c', 'd'] })
    await answer()
    expect(hook).toMatchObject({ dirty: true, draft: { tags: ['a', 'b', 'c', 'd'] } })
  })

  describe('tags that others add meanwhile', () => {
    const named = (...names: string[]) => names.map((name) => ({ id: name, name }))
    const stored = () => server.entities.e1.tags.map((tag) => tag.name)
    const sentTags = () => server.sent.filter((s) => s.route.endsWith('/tags')).map((s) => s.body)

    beforeEach(async () => {
      server.entities.e1.tags = named('mine', 'old')
      await start('/e1/edit')
      server.entities.e1.tags = named('mine', 'old', 'theirs')
    })

    it('stay, and are shown after the save', async () => {
      write({ tags: ['mine', 'new'] })
      expect(await save()).toMatchObject({ tags: named('mine', 'new', 'theirs') })
      expect(sentTags()).toEqual([{ add: ['new'], remove: ['old'] }])
      expect(hook).toMatchObject({ dirty: false, draft: { tags: ['mine', 'new', 'theirs'] } })
    })

    it('are shown after a save that leaves the tags alone', async () => {
      write({ body: 'one two' })
      await save()
      expect(sentTags()).toEqual([])
      expect(hook).toMatchObject({ dirty: false, draft: { tags: ['mine', 'old', 'theirs'] } })
    })

    it('do not bring back what one of them removed, though the draft still has it', async () => {
      server.entities.e1.tags = named('old')
      write({ tags: ['mine', 'old', 'new'] })
      await save()
      expect(sentTags()).toEqual([{ add: ['new'], remove: [] }])
      expect(stored()).toEqual(['new', 'old'])
      expect(hook).toMatchObject({ dirty: false, draft: { tags: ['new', 'old'] } })
    })

    it('stay next to what is changed while the save runs', async () => {
      write({ tags: ['mine', 'old', 'new'] })
      const { answer } = await startSaving('PATCH /entities/e1/tags')
      write({ tags: ['old', 'new', 'late'] })
      await answer()
      expect(hook).toMatchObject({ dirty: true, draft: { tags: ['new', 'old', 'theirs', 'late'] } })

      await save()
      expect(sentTags()[1]).toEqual({ add: ['late'], remove: ['mine'] })
      expect(stored()).toEqual(['late', 'new', 'old', 'theirs'])
      expect(hook.dirty).toBe(false)
    })

    it('stay when the tags fail and are saved again', async () => {
      write({ tags: ['mine', 'new'] })
      server.refuse['PATCH /entities/e1/tags'] = 'offline'
      expect(await save()).toBeNull()
      expect(hook.error).toBe('Saved, but not the tags: Could not reach the server — try again.')
      expect(hook).toMatchObject({ dirty: true, draft: { tags: ['mine', 'new'] } })

      server.refuse = {}
      await save()
      expect(sentTags()[1]).toEqual({ add: ['new'], remove: ['old'] })
      expect(stored()).toEqual(['mine', 'new', 'theirs'])
      expect(hook).toMatchObject({ error: null, dirty: false })
    })
  })

  it.each([
    ['offline', 'Could not reach the server — try again.'],
    [{ status: 401, detail: 'Not authenticated' }, "You're logged out. Log in in another tab, then save again."],
    [{ status: 409, detail: 'Could not allocate a unique slug — try again' }, 'Could not allocate a unique slug — try again'],
    [{ status: 422, detail: "'Age' is required" }, "'Age' is required"],
  ] as const)('keeps everything when a save fails (%o), and saves it the next time', async (refusal, error) => {
    await start('/new')
    write({ name: 'Mira', body: 'one' })
    server.refuse['POST /entities'] = refusal
    const { answer, result } = await startSaving('POST /entities')
    write({ body: 'one two' })
    await answer()
    expect(await result).toBeNull()
    expect(hook).toMatchObject({ error, dirty: true, saving: false, draft: { name: 'Mira', body: 'one two' } })

    server.refuse = {}
    const next = await startSaving('POST /entities')
    expect(hook.error).toBeNull()
    await next.answer()
    expect(await next.result).toMatchObject({ body: 'one two' })
    expect(hook).toMatchObject({ error: null, dirty: false })
  })

  it('can be saved again after an answer that makes no sense', async () => {
    await start('/new?name=Mira')
    server.garbles = 'POST /entities'
    expect(await save()).toBeNull()
    expect(hook).toMatchObject({ saving: false, draft: { name: 'Mira' } })
    expect(hook.error).not.toBeNull()
    server.garbles = ''
    expect(await save()).toMatchObject({ name: 'Mira' })
  })

  it('says at once that a save failed when the browser is offline, instead of waiting', async () => {
    await start('/e1/edit')
    write({ body: 'one two' })
    server.refuse['PATCH /entities/e1'] = 'offline'
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    act(() => void window.dispatchEvent(new Event('offline')))
    try {
      expect(await save()).toBeNull()
      expect(hook).toMatchObject({ saving: false, error: 'Could not reach the server — try again.' })
    } finally {
      vi.restoreAllMocks()
      act(() => void window.dispatchEvent(new Event('online')))
    }
  })

  it('restores an old version, also without any change', async () => {
    const router = await start('/e1/edit?version=1')
    const { answer, result } = await startSaving('PATCH /entities/e1')
    write({ body: 'none at all' })
    await answer()
    expect(await result).toMatchObject({ name: 'Mirabel', custom_fields: {} })
    // All of the version but the dates, which are the same, and nothing it
    // doesn't know about.
    expect(server.sent).toEqual([
      {
        route: 'PATCH /entities/e1',
        body: {
          entity_type_id: 't-person', name: 'Mirabel', summary: '', body: 'none', dev_notes: '',
          custom_fields: { 'f-age': null },
        },
      },
    ])
    expect(hook).toMatchObject({ version: undefined, dirty: true })

    await go(router, '/e1/edit', { replace: true })
    expect(hook).toMatchObject({ status: 'ready', dirty: true, draft: { body: 'none at all' } })
    await save()
    expect(server.sent[1].body).toEqual({ body: 'none at all' })
  })

  it('goes on without loading again once an old version is restored', async () => {
    const router = await start('/e1/edit?version=1')
    await save()
    expect(hook).toMatchObject({ dirty: false, version: undefined, draft: { body: 'none' } })
    statuses = []
    await go(router, '/e1/edit', { replace: true })
    expect(new Set(statuses)).toEqual(new Set(['ready']))
    expect(hook.draft.body).toBe('none')
  })

  it('has the lists on their way before it is done, and lets a newer request win', async () => {
    let cloth!: ReturnType<typeof useClothWorld>
    function Cloth() {
      cloth = useClothWorld('w1')
      return null
    }
    const List = () => <p>{useQuery(listEntitiesOptions({ path: { world_id: 'w1' } })).data?.total}</p>
    const show = (list: boolean) => (
      <>
        <Client />
        <Cloth />
        {list && <List />}
        <Routes>
          <Route path="/worlds/:worldId/entities/new" element={<Page />} />
        </Routes>
      </>
    )
    const { rerender } = renderWithProviders(show(true), { route: '/worlds/w1/entities/new' })
    await screen.findByText('2')
    await waitFor(() => expect(cloth.world?.count).toBe(2))
    // As on the page: the list isn't on screen while someone writes.
    rerender(show(false))
    await waitFor(() => expect(hook.status).toBe('ready'))
    write({ name: 'Mira' })

    server.asked = []
    const answerOld = server.hold('GET ')
    let count = 0
    await act(async () => {
      await hook.save()
      expect(server.asked).toEqual(
        expect.arrayContaining(['GET /entities', 'GET /entities/types', 'GET ', 'GET /graph/overview']),
      )
      void answerOld()
      count = (await cloth.refresh()).count
    })
    expect(count).toBe(3)
    rerender(show(true))
    expect(screen.getByText('3')).toBeInTheDocument()
  })
})

describe('moving on', () => {
  it('stays the same draft from `new` to the entity it made', async () => {
    const router = await start('/new?name=Mira')
    const { answer, result } = await startSaving('POST /entities')
    write({ body: 'more' })
    await answer()
    expect((await result)?.id).toBe('e9')

    statuses = []
    await go(router, '/e9/edit', { replace: true, state: { saved: true } })
    await waitFor(() => expect(server.asked).toContain('GET /entities/e9'))
    await act(async () => {})
    expect(new Set(statuses)).toEqual(new Set(['ready']))
    expect(hook).toMatchObject({ dirty: true, draft: { name: 'Mira', body: 'more' }, saved: { id: 'e9' } })
    await save()
    expect(routes()).toEqual(['POST /entities', 'PATCH /entities/e9'])
  })

  it('starts over for another entity, and for the next new one', async () => {
    const router = await start('/new?name=Mira')
    await save()
    await go(router, '/e9/edit', { state: { saved: true } })
    await go(router, '/e2/edit')
    await waitFor(() => expect(hook.status).toBe('ready'))
    expect(hook.draft).toMatchObject({ name: 'Tomas', body: 'two' })
    expect(hook.saved?.id).toBe('e2')
    await go(router, '/new')
    await waitFor(() => expect(hook.status).toBe('ready'))
    expect(hook.draft).toMatchObject({ name: '', body: '' })
    expect(hook.saved).toBeUndefined()
  })

  it('has another id for each draft, from the first moment at the next address', async () => {
    // By address: an answer that comes in just before a move still draws the
    // page at the old one, with the old id.
    const idsAt = (address: string) =>
      new Set(drawn.filter(({ at }) => at === address).map(({ id }) => id))
    const router = await start('/new?name=Mira')
    const { id } = hook
    await save()
    await go(router, '/e9/edit', { state: { saved: true } })
    write({ body: 'more' })
    await save()
    expect(idsAt('/new?name=Mira')).toEqual(new Set([id]))
    expect(idsAt('/e9/edit')).toEqual(new Set([id]))

    await go(router, '/e2/edit')
    await waitFor(() => expect(hook.status).toBe('ready'))
    expect(idsAt('/e2/edit')).toContain(hook.id)
    expect(idsAt('/e2/edit')).not.toContain(id)
    const next = hook.id
    await go(router, '/e2/edit?version=1')
    expect(idsAt('/e2/edit?version=1')).toContain(hook.id)
    expect(idsAt('/e2/edit?version=1')).not.toContain(next)
  })

  it('does not mix up two entities when the answer for the first comes late', async () => {
    const router = await start('/e1/edit')
    write({ body: 'one two' })
    const { answer } = await startSaving('PATCH /entities/e1')
    await go(router, '/e2/edit', { state: { saved: true } })
    await waitFor(() => expect(hook.status).toBe('ready'))
    write({ body: 'two three' })
    expect(await save()).toMatchObject({ id: 'e2', body: 'two three' })
    await answer()
    expect(hook).toMatchObject({ dirty: false, saved: { id: 'e2' }, draft: { name: 'Tomas', body: 'two three' } })
  })

  it('opens an old version at the same address only over saved text', async () => {
    const router = await start('/e1/edit')
    write({ body: 'one two' })
    await go(router, '/e1/edit?version=1')
    expect(hook).toMatchObject({ status: 'ready', dirty: true, draft: { body: 'one two' } })
    await save()
    expect(hook.draft.body).toBe('one two')
    await go(router, '/e1/edit')
    await go(router, '/e1/edit?version=1')
    await waitFor(() => expect(hook.version).toBeDefined())
    expect(hook.draft.body).toBe('none')
  })
})

it('stays the same draft during a save, also if only the address says `version`', async () => {
  const router = await start('/e1/edit')
  write({ body: 'one two' })
  const { answer } = await startSaving('PATCH /entities/e1')
  write({ body: 'one' })
  await go(router, '/e1/edit?version=1')
  await answer()
  expect(hook).toMatchObject({ status: 'ready', dirty: true, draft: { body: 'one' } })
})

it('shows another version that is picked after one could not be restored', async () => {
  server.versions[2] = { ...OLD, body: 'second' }
  const router = await start('/e1/edit?version=1')
  server.refuse['PATCH /entities/e1'] = 'offline'
  await save()
  expect(hook.error).not.toBeNull()
  await go(router, '/e1/edit?version=2')
  await waitFor(() => expect(hook).toMatchObject({ status: 'ready', draft: { body: 'second' } }))
  expect(hook).toMatchObject({ error: null, dirty: false })
})

describe('updating the address', () => {
  const UPDATE_SLUG = 'POST /entities/e1/slug'
  const address = () => [hook.saved?.slug, hook.saved?.slug_outdated]

  it('changes nothing else, for the next page too', async () => {
    Object.assign(server.entities.e1, { slug: 'nan', slug_outdated: true })
    await start('/e1/edit')
    write({ body: 'one more' })
    const { draft } = hook
    await act(() => hook.updateAddress())
    expect(address()).toEqual(['mira', false])
    expect(hook.draft).toEqual(draft)
    expect(hook.dirty).toBe(true)
    expect(client.getQueryData(ENTITY_KEY)).toMatchObject({ slug: 'mira', body: 'one' })
  })

  it('is done before a save, so that the last answer is the newest', async () => {
    server.published = true
    Object.assign(server.entities.e1, { slug: 'nan', slug_outdated: true })
    await start('/e1/edit')
    const answer = server.hold(UPDATE_SLUG)
    let updated!: Promise<unknown>
    await act(async () => void (updated = hook.updateAddress()))
    write({ name: 'Mirabel' })
    let saved!: ReturnType<typeof hook.save>
    await act(async () => void (saved = hook.save()))
    expect(hook.saving).toBe(true)
    expect(routes()).toEqual([UPDATE_SLUG])
    await answer()
    await act(() => Promise.all([updated, saved]))
    expect(routes()).toEqual([UPDATE_SLUG, 'PATCH /entities/e1'])
    expect(address()).toEqual(['mira', true])
  })

  it('can be done again once it is over, and for the next entity at once', async () => {
    server.entities.e1.slug_outdated = true
    const router = await start('/e1/edit')
    server.refuse[UPDATE_SLUG] = 'offline'
    await act(() => expect(hook.updateAddress()).rejects.toThrow())
    server.refuse = {}
    const answer = server.hold(UPDATE_SLUG)
    let updated!: Promise<unknown>
    await act(async () => void (updated = hook.updateAddress()))
    await go(router, '/e2/edit')
    await waitFor(() => expect(hook.status).toBe('ready'))
    await act(() => hook.updateAddress())
    expect(routes()).toEqual([UPDATE_SLUG, UPDATE_SLUG, 'POST /entities/e2/slug'])
    await answer()
    await updated
  })

  it('does not keep a save from being sent if it fails', async () => {
    await start('/e1/edit')
    server.refuse[UPDATE_SLUG] = 'offline'
    write({ name: 'Mirabel' })
    await act(async () => {
      const updated = hook.updateAddress()
      await Promise.all([expect(updated).rejects.toThrow(), hook.save()])
    })
    expect(server.entities.e1.name).toBe('Mirabel')
    expect(hook.dirty).toBe(false)
  })
})

describe('another tab', () => {
  it('does not start over when the entity is fetched again', async () => {
    await start('/e1/edit')
    write({ body: 'one two' })
    server.entities.e1 = entity({ body: 'three', summary: 'From another tab.' })
    server.asked = []
    await act(() => client.invalidateQueries())
    expect(server.asked).toContain('GET /entities/e1')
    expect(hook).toMatchObject({ status: 'ready', dirty: true, draft: { body: 'one two', summary: '' } })
  })

  it('does not undo what was saved there', async () => {
    await start('/e1/edit')
    write({ summary: 'A keeper.' })
    server.entities.e1 = entity({
      body: 'one, and a chapter', hidden_from_public: true, custom_fields: { 'f-age': 40 },
      tags: [{ id: 'sea', name: 'sea' }],
    })
    await save()
    expect(server.sent).toEqual([{ route: 'PATCH /entities/e1', body: { summary: 'A keeper.' } }])
    expect(hook.draft).toMatchObject({
      summary: 'A keeper.', body: 'one, and a chapter', hidden: true, fields: { 'f-age': 40 }, tags: ['sea'],
    })
    expect(hook.dirty).toBe(false)
  })
})

describe('restoring an old version', () => {
  it('leaves the tags alone', async () => {
    server.entities.e1.tags = [{ id: 'sea', name: 'sea' }]
    await start('/e1/edit?version=1')
    server.entities.e1.tags = [{ id: 'sea', name: 'sea' }, { id: 'theirs', name: 'theirs' }]
    await save()
    expect(routes()).toEqual(['PATCH /entities/e1'])
    expect(hook.draft.tags).toEqual(['sea', 'theirs'])
  })
})

describe('leaving during a save', () => {
  it('asks, and goes on once everything is saved', async () => {
    await start('/e1/edit')
    write({ body: 'one two' })
    const { answer } = await startSaving('PATCH /entities/e1')
    await userEvent.click(screen.getByRole('link', { name: 'Away' }))
    await screen.findByRole('alertdialog')
    await answer()
    expect(await screen.findByText('elsewhere')).toBeInTheDocument()
  })

  it('asks although every change was undone, as the server is getting them', async () => {
    await start('/e1/edit')
    write({ body: 'one two', hidden: true })
    const { answer } = await startSaving('PATCH /entities/e1')
    write({ body: 'one', hidden: false })
    expect(hook).toMatchObject({ saving: true, dirty: true })
    await userEvent.click(screen.getByRole('link', { name: 'Away' }))
    const dialog = await screen.findByRole('alertdialog')
    // Saved, but not what the draft says by now.
    await answer()
    expect(hook).toMatchObject({ saving: false, dirty: true, draft: { body: 'one', hidden: false } })
    expect(dialog).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await save()
    expect(server.sent[1].body).toEqual({ body: 'one', hidden_from_public: false })
    expect(hook.dirty).toBe(false)
  })

  it('asks although a tag was put back that is just being removed', async () => {
    server.entities.e1.tags = [{ id: 'sea', name: 'sea' }]
    await start('/e1/edit')
    write({ tags: [] })
    const { answer } = await startSaving('PATCH /entities/e1/tags')
    write({ tags: ['sea'] })
    expect(hook).toMatchObject({ saving: true, dirty: true })
    await answer()
    expect(hook).toMatchObject({ saving: false, dirty: true, draft: { tags: ['sea'] } })
  })

  it.each([true, false])('asks while an old version is being restored (it works: %s)', async (works) => {
    await start('/e1/edit?version=1')
    if (!works) server.refuse['PATCH /entities/e1'] = 'offline'
    const { answer } = await startSaving('PATCH /entities/e1')
    await userEvent.click(screen.getByRole('link', { name: 'Away' }))
    const dialog = await screen.findByRole('alertdialog')
    await answer()
    if (works) {
      expect(await screen.findByText('elsewhere')).toBeInTheDocument()
      expect(hook.dirty).toBe(false)
    } else {
      expect(dialog).toBeInTheDocument()
      expect(hook).toMatchObject({ dirty: true, error: 'Could not reach the server — try again.' })
    }
  })

  it('stays if the save fails', async () => {
    await start('/e1/edit')
    write({ body: 'one two' })
    server.refuse['PATCH /entities/e1'] = 'offline'
    const { answer } = await startSaving('PATCH /entities/e1')
    await userEvent.click(screen.getByRole('link', { name: 'Away' }))
    const dialog = await screen.findByRole('alertdialog')
    await answer()
    expect(dialog).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(hook).toMatchObject({ dirty: true, draft: { body: 'one two' } })
  })

  it.each(['before', 'after'])('still finishes, and coming back %s it shows the text', async (when) => {
    const router = await start('/e1/edit')
    write({ body: 'one two', tags: ['sea'] })
    const { answer } = await startSaving('PATCH /entities/e1')
    await userEvent.click(screen.getByRole('link', { name: 'Away' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
    await screen.findByText('elsewhere')

    // Back while the server still says what it said before the save, and that
    // reaches the browser before the answer to the save, or only after it.
    const stored = server.entities.e1
    server.entities.e1 = entity()
    const answerOld = server.hold('GET /entities/e1')
    await go(router, '/e1/edit')
    await waitFor(() => expect(server.asked.filter((r) => r === 'GET /entities/e1')).toHaveLength(2))
    if (when === 'before') {
      await answerOld()
      await waitFor(() => expect(client.isFetching({ queryKey: ENTITY_KEY })).toBe(0))
    }
    expect(hook.status).toBe('loading')
    server.entities.e1 = stored
    await answer()
    await answerOld()
    await waitFor(() => expect(hook.status).toBe('ready'))
    expect(routes()).toEqual(['PATCH /entities/e1', 'PATCH /entities/e1/tags'])
    expect(hook.draft).toMatchObject({ body: 'one two', tags: ['sea'] })
  })
})
