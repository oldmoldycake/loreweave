import type { EntityRef, RelationshipOut, RelationshipTypeOut } from '../../api/generated/types.gen'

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

function fmtDate(y?: number | null, m?: number | null, d?: number | null): string {
  if (y == null) return ''
  return [y, m, d].filter((part) => part != null).join('-')
}

export function fmtDateRange(rel: RelationshipOut): string {
  const start = fmtDate(rel.start_year, rel.start_month, rel.start_day)
  const end = fmtDate(rel.end_year, rel.end_month, rel.end_day)
  if (start && end) return `${start} – ${end}`
  if (start) return `from ${start}`
  if (end) return `until ${end}`
  return ''
}
