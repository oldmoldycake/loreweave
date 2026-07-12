import type { FieldDefinitionOut } from '../../api/generated/types.gen'

export type FieldValue = string | number | boolean | string[] | null

/** Form state: definition id → raw draft value. */
export type FieldDraft = Record<string, FieldValue>

const isEmpty = (value: FieldValue | undefined): boolean =>
  value === '' || value === null || value === undefined ||
  (Array.isArray(value) && value.length === 0)

/** Create-mode seed: `config.default` presets (a frontend concern — the
 * server never auto-writes defaults). */
export function defaultDraft(definitions: FieldDefinitionOut[]): FieldDraft {
  const draft: FieldDraft = {}
  for (const def of definitions) {
    const preset = (def.config as { default?: FieldValue }).default
    if (preset !== undefined) draft[def.id] = preset
  }
  return draft
}

/** Edit-mode seed: the entity's stored values for the type's definitions
 * (orphaned keys are already stripped server-side, but filter anyway). */
export function draftFromEntity(
  definitions: FieldDefinitionOut[],
  values: Record<string, unknown>,
): FieldDraft {
  const draft: FieldDraft = {}
  for (const def of definitions) {
    if (def.id in values) draft[def.id] = values[def.id] as FieldValue
  }
  return draft
}

/** Create payload: empties are simply not sent. */
export function draftToPayload(draft: FieldDraft): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {}
  for (const [key, value] of Object.entries(draft)) {
    if (!isEmpty(value)) out[key] = value
  }
  return out
}

export const NUMBER_FIELD_ERROR = 'Number fields must be finite numbers'

/**
 * True if every number-field draft is blank (unset) or a finite number.
 * A syntactically valid entry like "1e400" parses to Infinity, which
 * JSON.stringify turns into null — the clear-sentinel — so callers must
 * check this before submitting rather than trusting Number(). Non-finite
 * parses are kept in the draft as their raw string (see CustomFieldInputs).
 */
export function numberFieldsAreValid(
  definitions: FieldDefinitionOut[],
  draft: FieldDraft,
): boolean {
  return definitions.every((def) => {
    if (def.field_type !== 'number') return true
    const value = draft[def.id]
    if (value === undefined || value === '') return true
    return typeof value === 'number' && Number.isFinite(value)
  })
}

/** PATCH payload: the server merges per key, so a key the entity HAD that
 * is now empty must be sent as explicit null (= clear). */
export function draftToPatch(
  draft: FieldDraft,
  original: Record<string, unknown>,
): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {}
  for (const [key, value] of Object.entries(draft)) {
    if (isEmpty(value)) {
      if (key in original) out[key] = null
    } else {
      out[key] = value
    }
  }
  return out
}
