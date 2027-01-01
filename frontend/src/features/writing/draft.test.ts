import { describe, expect, it } from 'vitest'
import type { EntityOut } from '../../api/generated/types.gen'
import { EMPTY_DATES } from '../dates/dates'
import {
  addTags,
  catchUp,
  draftFrom,
  draftToCreate,
  draftToUpdate,
  EMPTY_DRAFT,
  isSameDraft,
  type EntityDraft,
} from './draft'

const ENTITY: EntityOut = {
  id: 'e1', entity_type_id: 't-person', name: 'Mira', slug: 'mira', summary: 'A keeper.',
  body: 'She waits.', dev_notes: '', hidden_from_public: false,
  custom_fields: { 'f-age': 33, 'f-home': 'e2' },
  start_era_id: 'era1', start_year: 12, start_month: null, start_day: null,
  end_era_id: null, end_year: null, end_month: null, end_day: null,
  tags: [{ id: 'tag1', name: 'keeper' }, { id: 'tag2', name: 'sea' }],
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}
const stored = draftFrom(ENTITY)
const change = (patch: Partial<EntityDraft>): EntityDraft => ({ ...stored, ...patch })

describe('isSameDraft', () => {
  it('sees a change in any part', () => {
    expect(isSameDraft(stored, draftFrom(structuredClone(ENTITY)))).toBe(true)
    for (const patch of [
      { typeId: 't-place' },
      { name: 'Mira K' },
      { summary: '' },
      { body: 'She waits' },
      { devNotes: 'x' },
      { fields: { ...stored.fields, 'f-age': 34 } },
      { fields: {} },
      { dates: { ...stored.dates, sm: '4' } },
      { tags: ['keeper'] },
      { hidden: true },
    ])
      expect(isSameDraft(change(patch), stored)).toBe(false)
  })

  it('takes a field that was filled and emptied again for untouched, and tags in any order', () => {
    expect(isSameDraft(change({ fields: { ...stored.fields, 'f-new': '' } }), stored)).toBe(true)
    expect(isSameDraft(change({ tags: ['sea', 'keeper'] }), stored)).toBe(true)
    expect(isSameDraft(change({ tags: ['sea', 'sea'] }), stored)).toBe(false)
  })
})

describe('draftToUpdate', () => {
  it('sends only what changed', () => {
    expect(draftToUpdate(stored, ENTITY, false)).toEqual({})
    expect(draftToUpdate(change({ body: 'She left.', hidden: true }), ENTITY, false)).toEqual({
      body: 'She left.',
      hidden_from_public: true,
    })
    expect(
      draftToUpdate(change({ dates: { ...EMPTY_DATES, se: 'era1', sy: '13' } }), ENTITY, false),
    ).toEqual({
      start_era_id: 'era1', start_year: 13, start_month: null, start_day: null,
      end_era_id: null, end_year: null, end_month: null, end_day: null,
    })
  })

  it('sends changed fields with their type, and null for emptied ones', () => {
    const fields = { 'f-age': '', 'f-home': 'e2', 'f-new': '' }
    expect(draftToUpdate(change({ fields }), ENTITY, false)).toEqual({
      entity_type_id: 't-person',
      custom_fields: { 'f-age': null },
    })
  })

  it('sends nothing about the fields of the type before', () => {
    expect(draftToUpdate(change({ typeId: 't-place', fields: {} }), ENTITY, false)).toEqual({
      entity_type_id: 't-place',
    })
  })

  it('sends all of a version that is restored, but the dates only if they differ', () => {
    const text = { name: 'Mira', summary: 'A keeper.', body: 'She waits.', dev_notes: '' }
    const all = { entity_type_id: 't-person', ...text, custom_fields: ENTITY.custom_fields }
    expect(draftToUpdate(stored, ENTITY, true)).toEqual(all)
    expect(draftToUpdate(change({ dates: { ...stored.dates, sy: '13' } }), ENTITY, true)).toEqual({
      ...all,
      start_era_id: 'era1', start_year: 13, start_month: null, start_day: null,
      end_era_id: null, end_year: null, end_month: null, end_day: null,
    })
  })
})

it('sends a new entity whole, without what was left empty', () => {
  const draft = {
    ...EMPTY_DRAFT, typeId: 't-person', name: 'Mira', hidden: true,
    fields: { 'f-age': 33, 'f-home': '' }, dates: { ...EMPTY_DATES, se: 'era1', sy: '12' },
  }
  expect(JSON.parse(JSON.stringify(draftToCreate(draft)))).toEqual({
    entity_type_id: 't-person', name: 'Mira', summary: '', body: '', dev_notes: '',
    custom_fields: { 'f-age': 33 }, start_era_id: 'era1', start_year: 12, hidden_from_public: true,
  })
})

describe('catchUp', () => {
  it('takes over what the server stored, but not over what was changed meanwhile', () => {
    const sent = change({ name: 'Mira ', body: 'one', fields: { 'f-age': 34, 'f-home': 'e2' } })
    const draft = { ...sent, body: 'one two', fields: { 'f-age': 34, 'f-home': 'e3' } }
    const answer = change({
      name: 'Mira', body: 'one', summary: 'From another tab.', fields: { 'f-age': 34, 'f-home': 'e2' },
    })
    expect(catchUp(draft, sent, answer)).toEqual({
      ...answer,
      body: 'one two',
      fields: { 'f-age': 34, 'f-home': 'e3' },
    })
    expect(catchUp(sent, sent, answer)).toEqual(answer)
  })

  it('takes over the tags of others, with what was added or removed meanwhile', () => {
    const sent = change({ tags: ['a', 'b'] })
    const draft = change({ tags: ['b', 'c'] })
    const answer = change({ tags: ['a', 'b', 'c', 'theirs'] })
    expect(catchUp(draft, sent, answer).tags).toEqual(['b', 'c', 'theirs'])
    expect(catchUp(sent, sent, answer).tags).toEqual(answer.tags)
  })

  it('keeps the fields of a type that was picked meanwhile', () => {
    const draft = change({ typeId: 't-place', fields: { 'f-size': 'small' } })
    expect(catchUp(draft, stored, stored)).toEqual(draft)
    // Also of the type before, picked again while the other was being saved.
    const place = change({ typeId: 't-place', fields: { 'f-size': 'small' } })
    expect(catchUp(stored, place, place)).toEqual(stored)
  })
})

describe('addTags', () => {
  it('adds each once, as the server will store it', () => {
    expect(addTags(['sea'], ' #Sea Folk, sea,, OLD ,old,# ')).toEqual(['sea', 'sea-folk', 'old'])
    expect(addTags(['sea'], ' , ')).toEqual(['sea'])
  })
})
