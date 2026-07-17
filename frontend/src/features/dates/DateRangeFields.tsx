import type { CalendarDef } from '../calendars/engine'
import { dateSideError, type DateRangeDraft } from './dates'

const inputCls =
  'w-16 rounded border border-hairline bg-ground px-1.5 py-0.5 text-xs text-ink'
const selectCls =
  'rounded border border-hairline bg-ground px-1.5 py-0.5 text-xs text-ink'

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
        <select
          aria-label={`${label} era`}
          className={selectCls}
          value={dates[e]}
          onChange={(ev) => patch(e)(ev.target.value)}
        >
          <option value="">—</option>
          {calendar.eras.map((era) => (
            <option key={era.id ?? era.position} value={era.id ?? ''}>
              {era.abbreviation}
            </option>
          ))}
        </select>
        {numField(y, `${label} year`)}
        <select
          aria-label={`${label} month`}
          className={selectCls}
          value={dates[m]}
          onChange={(ev) => patch(m)(ev.target.value)}
        >
          <option value="">—</option>
          {calendar.months.map((month) => (
            <option key={month.position} value={String(month.position + 1)}>
              {month.name}{month.is_intercalary ? ' *' : ''}
            </option>
          ))}
        </select>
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
