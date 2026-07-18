import type { EntityRef, RelationshipOut, RelationshipTypeOut } from '../../api/generated/types.gen'
import type { CalendarDef } from '../calendars/engine'
import { datesAreValid, fmtRange } from '../dates/dates'
import type { RelationshipDates } from './RelationshipDetailFields'

export type LabelOption = {
  typeId: string
  /** true → the picked "other" entity becomes the source (inverse reading). */
  inverse: boolean
  label: string
}

export function labelOptions(types: RelationshipTypeOut[]): LabelOption[] {
  return types.flatMap((t) =>
    t.is_symmetric
      ? [{ typeId: t.id, inverse: false, label: t.forward_label }]
      : [
          { typeId: t.id, inverse: false, label: t.forward_label },
          { typeId: t.id, inverse: true, label: t.inverse_label },
        ],
  )
}

export function relationshipLabel(
  rel: RelationshipOut,
  typesById: Map<string, RelationshipTypeOut>,
  entityId: string,
): string {
  const t = typesById.get(rel.relationship_type_id)
  if (!t) return ''
  if (t.is_symmetric || rel.source.id === entityId) return t.forward_label
  return t.inverse_label
}

export function otherEnd(rel: RelationshipOut, entityId: string): EntityRef {
  return rel.source.id === entityId ? rel.target : rel.source
}

export function fmtDateRange(rel: RelationshipOut, cal?: CalendarDef | null): string {
  return fmtRange(rel, cal)
}

export const NUMERIC_FIELD_ERROR = 'Dates and weight must be numbers'

/** Delegates date parts to the shared dates module; weight stays local. */
export function numericFieldsAreValid(dates: RelationshipDates, weight: string): boolean {
  return datesAreValid(dates) && (weight.trim() === '' || !Number.isNaN(Number(weight)))
}
