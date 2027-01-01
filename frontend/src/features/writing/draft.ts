/** What someone writes about an entity before it's saved, and how that compares
 * to what the server has. useEntityDraft loads and saves it. */
import type {
  EntityCreate,
  EntityOut,
  EntityUpdate,
  EntityVersionOut,
  FieldDefinitionOut,
} from '../../api/generated/types.gen'
import {
  DATE_FIELD_ERROR,
  dateDraftFrom,
  dateDraftToCreate,
  dateDraftToPatch,
  datesAreValid,
  EMPTY_DATES,
  type DateRangeDraft,
} from '../dates/dates'
import {
  draftToPatch,
  draftToPayload,
  isEmpty,
  NUMBER_FIELD_ERROR,
  numberFieldsAreValid,
  type FieldDraft,
  type FieldValue,
} from '../fields/fieldValues'
import { requiredError } from '../forms/validation'

export interface EntityDraft {
  typeId: string
  name: string
  summary: string
  body: string
  devNotes: string
  fields: FieldDraft
  dates: DateRangeDraft
  tags: string[]
  hidden: boolean
}

export type DraftProblem = { where: 'name' | 'dates' | 'fields'; message: string }

export const EMPTY_DRAFT: EntityDraft = {
  typeId: '',
  name: '',
  summary: '',
  body: '',
  devNotes: '',
  fields: {},
  dates: EMPTY_DATES,
  tags: [],
  hidden: false,
}

/** What the form starts with. Fields it has now, but not back then, become
 * empty; the ones of a deleted type are gone, so then the type stays. */
export function startFromVersion(entity: EntityOut, version: EntityVersionOut) {
  const { entity_type_id, custom_fields, ...rest } = version
  if (entity_type_id === null) return { ...entity, ...rest }
  const cleared = Object.fromEntries(Object.keys(entity.custom_fields).map((id) => [id, null]))
  return { ...entity, ...rest, entity_type_id, custom_fields: { ...cleared, ...custom_fields } }
}

export function draftFrom(entity: EntityOut): EntityDraft {
  return {
    typeId: entity.entity_type_id,
    name: entity.name,
    summary: entity.summary,
    body: entity.body,
    devNotes: entity.dev_notes,
    fields: entity.custom_fields as FieldDraft,
    dates: dateDraftFrom(entity),
    tags: entity.tags.map((tag) => tag.name),
    hidden: entity.hidden_from_public,
  }
}

const isSame = <T>(a: T, b: T) => a === b

const isSameValue = (a: FieldValue | undefined, b: FieldValue | undefined) =>
  (isEmpty(a) && isEmpty(b)) || JSON.stringify(a) === JSON.stringify(b)

/** In any order, and each counts once, as on the server. */
const areSameTags = (a: string[], b: string[]) =>
  JSON.stringify([...new Set(a)].sort()) === JSON.stringify([...new Set(b)].sort())

const COMPARE: {
  [Key in keyof EntityDraft]: (a: EntityDraft[Key], b: EntityDraft[Key]) => boolean
} = {
  typeId: isSame,
  name: isSame,
  summary: isSame,
  body: isSame,
  devNotes: isSame,
  fields: (a, b) => Object.keys({ ...a, ...b }).every((id) => isSameValue(a[id], b[id])),
  dates: (a, b) => (Object.keys(a) as (keyof DateRangeDraft)[]).every((key) => a[key] === b[key]),
  tags: areSameTags,
  hidden: isSame,
}

/** Whether one part of two drafts says the same. */
export function agree<Key extends keyof EntityDraft>(key: Key, a: EntityDraft, b: EntityDraft) {
  return COMPARE[key](a[key], b[key])
}

export function isSameDraft(a: EntityDraft, b: EntityDraft): boolean {
  return (Object.keys(COMPARE) as (keyof EntityDraft)[]).every((key) => agree(key, a, b))
}

/** What has to be put right before the draft can be saved. */
export function findProblem(
  draft: EntityDraft,
  definitions: FieldDefinitionOut[],
): DraftProblem | null {
  const nameError = requiredError('Name', draft.name)
  if (nameError) return { where: 'name', message: nameError }
  // Non-finite parses (e.g. 1e400 → Infinity) JSON-serialize to null, which
  // clears the field, so they must never be sent.
  if (!numberFieldsAreValid(definitions, draft.fields))
    return { where: 'fields', message: NUMBER_FIELD_ERROR }
  if (!datesAreValid(draft.dates)) return { where: 'dates', message: DATE_FIELD_ERROR }
  return null
}

/** A new entity. Its tags have a request of their own. */
export function draftToCreate(draft: EntityDraft): EntityCreate {
  return {
    entity_type_id: draft.typeId,
    name: draft.name,
    summary: draft.summary,
    body: draft.body,
    dev_notes: draft.devNotes,
    custom_fields: draftToPayload(draft.fields),
    ...dateDraftToCreate(draft.dates),
    // From the start: in a published world everyone could see it until a second
    // request.
    hidden_from_public: draft.hidden,
  }
}

/** Only what the draft changes about `entity`. The rest may have been changed in
 * another tab since, and must not be undone. `restoring` an old version sends all
 * of it, except for the dates if they're the same: with them, the save has to
 * wait for changes to the calendars, and can be refused because of them. A
 * version doesn't know whether the entity was hidden. */
export function draftToUpdate(
  draft: EntityDraft,
  entity: EntityOut,
  restoring: boolean,
): EntityUpdate {
  const stored = draftFrom(entity)
  const send = (key: keyof EntityDraft) => restoring || !agree(key, draft, stored)
  const before = agree('typeId', draft, stored) ? stored.fields : {}
  const fields = Object.entries(draftToPatch(draft.fields, before)).filter(
    ([id, value]) => restoring || !isSameValue(value, before[id]),
  )
  return {
    // The server checks fields against the type, so that goes with them.
    ...((send('typeId') || fields.length > 0) && { entity_type_id: draft.typeId }),
    ...(send('name') && { name: draft.name }),
    ...(send('summary') && { summary: draft.summary }),
    ...(send('body') && { body: draft.body }),
    ...(send('devNotes') && { dev_notes: draft.devNotes }),
    ...(fields.length > 0 && { custom_fields: Object.fromEntries(fields) }),
    ...(!agree('dates', draft, stored) && dateDraftToPatch(draft.dates)),
    ...(!agree('hidden', draft, stored) && { hidden_from_public: draft.hidden }),
  }
}

/** What `tags` changes about `before`. Tags are only ever sent like this: a whole
 * list would undo what others have added or removed in the meantime. */
export function tagChanges(before: string[], tags: string[]) {
  const without = (list: string[], other: string[]) => list.filter((tag) => !other.includes(tag))
  return { add: without(tags, before), remove: without(before, tags) }
}

/** The draft after a save: what the server has now, except where something was
 * changed after `sent` went off. */
export function catchUp(draft: EntityDraft, sent: EntityDraft, stored: EntityDraft): EntityDraft {
  const pick = <Key extends keyof EntityDraft>(key: Key) =>
    agree(key, draft, sent) ? stored[key] : draft[key]
  const typeId = pick('typeId')
  const typed = Object.entries(draft.fields).filter(([id, v]) => !isSameValue(v, sent.fields[id]))
  // Not all or nothing: the server's list may have tags of others, which have to
  // stay next to what was changed here.
  const { add, remove } = tagChanges(sent.tags, draft.tags)
  const tags = stored.tags.filter((tag) => !remove.includes(tag))
  return {
    typeId,
    name: pick('name'),
    summary: pick('summary'),
    body: pick('body'),
    devNotes: pick('devNotes'),
    // Fields belong to a type. If that changed meanwhile, they all did.
    fields:
      typeId === stored.typeId
        ? { ...stored.fields, ...Object.fromEntries(typed) }
        : draft.fields,
    dates: pick('dates'),
    tags: [...new Set([...tags, ...add])],
    hidden: pick('hidden'),
  }
}

/** What was typed for one tag, as the server will store it. Empty if there's no
 * name in it. */
export function tagName(typed: string): string {
  return typed.replace(/^[\s#]+/, '').trim().toLowerCase().replace(/\s+/g, '-')
}

/** With what was typed as tags, one or several with commas. In the form that the
 * server gives them, so that each is there only once and none changes later. */
export function addTags(tags: string[], typed: string): string[] {
  const added = typed.split(',').map(tagName)
  return [...new Set([...tags, ...added])].filter((tag) => tag !== '')
}
