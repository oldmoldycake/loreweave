import type { FieldDefinitionOut } from '../../api/generated/types.gen'

export type BatchFieldValue = string | number | boolean | string[] | null

export const NUMBER_VALUE_ERROR = 'Value must be a number'

/**
 * True if the raw bar input is submittable for the definition's kind.
 * A typo like "abc" on a number field parses to NaN — and "1e999" or
 * "Infinity" to a non-finite number — which JSON.stringify turns into
 * null, the documented clear-sentinel, so it would silently wipe the
 * field on every selected entity. Callers must check this before
 * enabling Apply rather than trusting Number(). Blank stays valid (clear).
 */
export function batchValueIsValid(def: FieldDefinitionOut, raw: string): boolean {
  if (def.field_type !== 'number') return true
  const trimmed = raw.trim()
  return trimmed === '' || Number.isFinite(Number(trimmed))
}

/** Coerce the batch bar's raw text/checkbox state into the API value for
 * the definition's kind. Empty input means null — clear the field. */
export function coerceBatchValue(
  def: FieldDefinitionOut,
  raw: string,
  checked: boolean,
): BatchFieldValue {
  if (def.field_type === 'boolean') return checked
  const trimmed = raw.trim()
  if (trimmed === '') return null
  if (def.field_type === 'number') return Number(trimmed)
  if (def.field_type === 'multi_select') {
    return trimmed.split(',').map((o) => o.trim()).filter(Boolean)
  }
  return trimmed
}

/** The BatchBar's two hide/show public-visibility menu entries — unlike
 * add_tags/set_field/add_relationship, neither needs further input, so
 * there's no draft state for them beyond the chosen operation itself. */
export type HiddenFromPublicOperation = 'hide_from_public' | 'show_to_public'

/** Maps a BatchBar hide/show menu choice to the boolean the API's
 * `set_hidden_from_public` batch op expects. */
export function hiddenFromPublicValue(operation: HiddenFromPublicOperation): boolean {
  return operation === 'hide_from_public'
}
