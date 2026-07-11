import type { FieldDefinitionOut } from '../../api/generated/types.gen'

export type BatchFieldValue = string | number | boolean | string[] | null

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
