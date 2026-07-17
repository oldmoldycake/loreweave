/** Simple Earth-like in-world dates — frontend twin of
 * backend/app/services/dates.py. v1.5 swaps this module (and the backend
 * seam) for calendar-aware handling; keep ALL date formatting/parsing here. */

export interface DateRangeDraft {
  sy: string
  sm: string
  sd: string
  ey: string
  em: string
  ed: string
}

export const EMPTY_DATES: DateRangeDraft = { sy: '', sm: '', sd: '', ey: '', em: '', ed: '' }

/** Structural match for EntityOut, RelationshipOut and the timeline items. */
export type DateParts = {
  start_year?: number | null
  start_month?: number | null
  start_day?: number | null
  end_year?: number | null
  end_month?: number | null
  end_day?: number | null
}

function fmtDate(y?: number | null, m?: number | null, d?: number | null): string {
  if (y == null) return ''
  return [y, m, d].filter((part) => part != null).join('-')
}

export function fmtRange(parts: DateParts): string {
  const start = fmtDate(parts.start_year, parts.start_month, parts.start_day)
  const end = fmtDate(parts.end_year, parts.end_month, parts.end_day)
  if (start && end) return `${start} – ${end}`
  if (start) return `from ${start}`
  if (end) return `until ${end}`
  return ''
}

const str = (v?: number | null): string => (v == null ? '' : String(v))

export function dateDraftFrom(parts: DateParts): DateRangeDraft {
  return {
    sy: str(parts.start_year), sm: str(parts.start_month), sd: str(parts.start_day),
    ey: str(parts.end_year), em: str(parts.end_month), ed: str(parts.end_day),
  }
}

const toInt = (v: string): number | undefined => (v.trim() === '' ? undefined : Number(v))
const toIntOrNull = (v: string): number | null => (v.trim() === '' ? null : Number(v))

/** Create payloads: blanks are omitted (server defaults them to null). */
export function dateDraftToCreate(d: DateRangeDraft) {
  return {
    start_year: toInt(d.sy), start_month: toInt(d.sm), start_day: toInt(d.sd),
    end_year: toInt(d.ey), end_month: toInt(d.em), end_day: toInt(d.ed),
  }
}

/** PATCH payloads: blanks become explicit null — the server-side "clear". */
export function dateDraftToPatch(d: DateRangeDraft) {
  return {
    start_year: toIntOrNull(d.sy), start_month: toIntOrNull(d.sm), start_day: toIntOrNull(d.sd),
    end_year: toIntOrNull(d.ey), end_month: toIntOrNull(d.em), end_day: toIntOrNull(d.ed),
  }
}

export const DATE_FIELD_ERROR = 'Date parts must be numbers'

/** NaN JSON-serializes to null — the clear sentinel — so a typo like "abc"
 * must never reach a payload (v0.3 lesson). */
export function datesAreValid(d: DateRangeDraft): boolean {
  return [d.sy, d.sm, d.sd, d.ey, d.em, d.ed].every(
    (v) => v.trim() === '' || !Number.isNaN(Number(v)),
  )
}
