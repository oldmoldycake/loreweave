import type { CalendarDef } from '../calendars/engine'
import { Select } from '../../components/ui'
import { dateSideError, type DateRangeDraft } from './dates'

const inputCls =
  'w-16 rounded border border-hairline bg-ground px-1.5 py-0.5 text-xs text-ink focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none'

/** Era + year + month + day inputs for an in-world date range, driven by
 * the world's ACTIVE calendar. Fully controlled. While the calendar is
 * loading (null) it renders the plain numeric fallback so forms never
 * block on the calendars query. */
export default function DateRangeFields({
  dates,
  onChange,
  calendar,
}: {
  dates: DateRangeDraft
  onChange: (dates: DateRangeDraft) => void
  calendar: CalendarDef | null
}) {
  const patch = (key: keyof DateRangeDraft) => (value: string) =>
    onChange({ ...dates, [key]: value })

  const numField = (key: keyof DateRangeDraft, label: string) => (
    <input
      aria-label={label}
      inputMode="numeric"
      className={inputCls}
      value={dates[key]}
      onChange={(e) => patch(key)(e.target.value)}
    />
  )

  if (!calendar) {
    return (
      <div className="flex flex-wrap items-center gap-1 text-xs text-ink-muted">
        from {numField('sy', 'start year')} {numField('sm', 'start month')}{' '}
        {numField('sd', 'start day')} to {numField('ey', 'end year')}{' '}
        {numField('em', 'end month')} {numField('ed', 'end day')}
      </div>
    )
  }

  const side = (label: 'start' | 'end', e: keyof DateRangeDraft,
    y: keyof DateRangeDraft, m: keyof DateRangeDraft, d: keyof DateRangeDraft) => {
    const error = dateSideError(calendar, dates, label)
    return (
      <span className="flex flex-wrap items-center gap-1">
        <Select
          size="sm"
          aria-label={`${label} era`}
          items={[
            { value: '', label: '—' },
            ...calendar.eras.map((era) => ({ value: era.id ?? '', label: era.abbreviation })),
          ]}
          value={dates[e]}
          onValueChange={patch(e)}
        />
        {numField(y, `${label} year`)}
        <Select
          size="sm"
          aria-label={`${label} month`}
          items={[
            { value: '', label: '—' },
            ...calendar.months.map((month) => ({
              value: String(month.position + 1),
              label: `${month.name}${month.is_intercalary ? ' *' : ''}`,
            })),
          ]}
          value={dates[m]}
          onValueChange={patch(m)}
        />
        {numField(d, `${label} day`)}
        {error && <span className="text-danger">{error}</span>}
      </span>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-1 text-xs text-ink-muted">
      from {side('start', 'se', 'sy', 'sm', 'sd')} to{' '}
      {side('end', 'ee', 'ey', 'em', 'ed')}
    </div>
  )
}
