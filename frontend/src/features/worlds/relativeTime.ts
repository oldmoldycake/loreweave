/** Small relative-time formatter for `last_entity_edit` on world cards/dashboards
 * — the one relative-time need in the app (elsewhere dates render as calendar-aware
 * absolute strings via features/dates/dates.ts, or plain toLocaleDateString for
 * out-of-world timestamps like invitation expiry). No date library in this repo;
 * Intl.RelativeTimeFormat covers it without one. */

const DIVISIONS: { amount: number; unit: Intl.RelativeTimeFormatUnit }[] = [
  { amount: 60, unit: 'second' },
  { amount: 60, unit: 'minute' },
  { amount: 24, unit: 'hour' },
  { amount: 7, unit: 'day' },
  { amount: 4.34524, unit: 'week' },
  { amount: 12, unit: 'month' },
  { amount: Number.POSITIVE_INFINITY, unit: 'year' },
]

/** `null`/`undefined` in ⇒ `null` out (no entities yet — caller decides what to show). */
export function formatRelativeTime(iso: string | null | undefined, now = new Date()): string | null {
  if (!iso) return null
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  let duration = (new Date(iso).getTime() - now.getTime()) / 1000
  for (const division of DIVISIONS) {
    if (Math.abs(duration) < division.amount) return rtf.format(Math.round(duration), division.unit)
    duration /= division.amount
  }
  return rtf.format(Math.round(duration), 'year')
}
