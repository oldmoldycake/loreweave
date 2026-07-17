import type { DateRangeDraft } from './dates'

/** Six numeric inputs for an in-world date range. Fully controlled. */
export default function DateRangeFields({
  dates,
  onChange,
}: {
  dates: DateRangeDraft
  onChange: (dates: DateRangeDraft) => void
}) {
  const dateField = (key: keyof DateRangeDraft, label: string) => (
    <input
      aria-label={label}
      inputMode="numeric"
      className="w-16 rounded border border-hairline bg-ground px-1.5 py-0.5 text-xs text-ink"
      value={dates[key]}
      onChange={(e) => onChange({ ...dates, [key]: e.target.value })}
    />
  )

  return (
    <div className="flex flex-wrap items-center gap-1 text-xs text-ink-muted">
      from {dateField('sy', 'start year')} {dateField('sm', 'start month')}{' '}
      {dateField('sd', 'start day')} to {dateField('ey', 'end year')}{' '}
      {dateField('em', 'end month')} {dateField('ed', 'end day')}
    </div>
  )
}
