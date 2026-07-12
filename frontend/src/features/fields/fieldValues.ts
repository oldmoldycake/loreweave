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
