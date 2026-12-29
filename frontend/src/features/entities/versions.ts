import type { EntityVersionListItem } from '../../api/generated/types.gen'

const LABELS: Record<EntityVersionListItem['changes'][number], string> = {
  type: 'Type',
  name: 'Name',
  summary: 'Summary',
  body: 'Body',
  dev_notes: 'Dev notes',
  custom_fields: 'Fields',
  dates: 'Dates',
}

export const NOTHING_LEFT = 'Something that has been deleted since'

/** "Name, summary, fields" */
export function changesLabel(version: EntityVersionListItem): string {
  if (version.number === 1) return 'Oldest version'
  if (version.changes.length === 0) return NOTHING_LEFT
  const [first, ...rest] = version.changes.map((c) => LABELS[c])
  return [first, ...rest.map((label) => label.toLowerCase())].join(', ')
}

export const savedAt = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export const authorName = (author: string | null): string => author ?? 'Unknown'
